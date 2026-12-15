// Selective momentum for the pump.fun 6-hour paper sprint.
//
// The bar is beating hold-cash (net PnL > 0 after every fee) while meeting
// the guardrail of a >= 0.01 SOL round trip on at least 20 coins, so this
// bot trades rarely and small:
//
//   * A curve only becomes a candidate when its last 30 slots show broad,
//     accelerating buy pressure: at least 7 SOL net inflow, 12+ buys from
//     18+ distinct wallets, price up 5-150% across the window and still
//     within 5% of the window high, on a curve at least 500 slots old with
//     8-60 SOL of real reserves (liquid enough to exit, not already done).
//   * One entry per coin, ever, sized at most 0.2 SOL and never more than
//     the harness's 1%-of-real-reserve order cap; at most 5 positions and
//     1.5 SOL of exposure at once. No pyramiding into a falling knife.
//   * Exits are mechanical and tight: -8% stop against cost, an 8%
//     trailing stop once the position has been +4%, or 300 slots held,
//     whichever comes first. Sell orders accept any slippage: getting out
//     matters more than the last basis point.
//   * Guardrail pacing: if distinct coins traded lag a 22-coin pace over
//     the first 4 hours, tiny 0.01 SOL probe round trips on liquid curves
//     (bought, then sold as soon as the buy lands) keep the run eligible
//     without risking real size on weak signals.
//   * "Late" is policed by price, not the clock: a curve already up more
//     than 150% inside one 30-slot window is skipped, however strong it
//     looks, and a hard cap of 40 momentum entries bounds total bleed.
//
// Deterministic: no clock, no randomness, no environment reads; iteration
// is over insertion-ordered maps fed by the batch stream, so the grader's
// two executions produce byte-identical action logs.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125; // protocol + creator fallback, for close-value marks

const P = {
  window: 30, // entry lookback, slots
  minNetSol: 7, // net buy SOL inside the window
  minBuys: 12,
  minBuyers: 18, // distinct buying wallets: breadth, not one whale
  minPriceUp: 0.05,
  maxPriceUp: 1.5, // already ran too far: skip the late entry
  nearHigh: 0.95,
  minRqSol: 8,
  maxRqSol: 60,
  minAge: 500, // slots since CreateEvent; fresh curves are dump bait
  stakeSol: 0.2, // per position, further clipped by the 1% reserve cap
  minBuySol: 0.01,
  buySlipBps: 1500,
  stopLoss: 0.08,
  trail: 0.08,
  trailArm: 0.04,
  maxHold: 300, // slots
  maxMain: 5,
  maxExposureSol: 1.5,
  maxMainEntries: 40, // hard cap on momentum entries over the whole run
  targetCoins: 22, // guardrail is 20; keep a small margin
  targetFills: 44,
  paceSecs: 14_400, // reach the guardrail pace within 4 hours
  probeSol: 0.01,
} as const;

interface Trade { slot: number; buy: boolean; sol: number; user: string; price: number }
interface Tape { created: number | null; trades: Trade[]; entered: boolean }
interface Held { opened: number; peakValue: number; invested: number; exiting: boolean; filled: boolean }

export function createStrategy(): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  const probes = new Map<Pubkey, boolean>(); // mint -> sell already sent
  const myCoins = new Set<Pubkey>();
  let myFills = 0;
  let mainEntries = 0;
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (!t) {
      t = { created: null, trades: [], entered: false };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Broad, accelerating buy pressure on this curve's recent tape? */
  function signal(t: Tape, now: number, rqSol: number): boolean {
    if (rqSol < P.minRqSol || rqSol > P.maxRqSol) return false;
    if (t.created === null || now - t.created < P.minAge) return false;
    const from = now - P.window;
    const mid = now - P.window / 2;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netOld = 0;
    let netNew = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const buyers = new Set<string>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      if (tr.slot <= mid) netOld += tr.buy ? tr.sol : -tr.sol;
      else netNew += tr.buy ? tr.sol : -tr.sol;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        buyers.add(tr.user);
      } else {
        sellSol += tr.sol;
      }
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < P.minBuys || buyers.size < P.minBuyers) return false;
    if (buySol - sellSol < P.minNetSol) return false;
    if (startPrice <= 0) return false;
    const up = last / startPrice - 1;
    if (up < P.minPriceUp || up > P.maxPriceUp) return false;
    if (last < high * P.nearHigh) return false;
    if (netNew <= 0 || netNew < netOld) return false; // still accelerating
    return true;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();

      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          tapeOf(e.mint).created = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          traded.add(e.mint);
        }
      }
      // keep only the lookback the signal reads, plus one anchor trade
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - P.window - 5) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      const sellPending = new Set<Pubkey>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
        if (po.order.side === 'sell') sellPending.add(po.order.mint);
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;
      const elapsed = firstTime !== null && lastTime !== null ? lastTime - firstTime : 0;

      // --- exits first: stop, trailing stop, or time limit
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (!pos) {
          if (!pendingByMint.has(mint)) held.delete(mint);
          continue;
        }
        h.filled = true;
        if (!curve || curve.complete || sellPending.has(mint)) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        const exit =
          h.exiting ||
          value < cost * (1 - P.stopLoss) ||
          (h.peakValue >= cost * (1 + P.trailArm) && value < h.peakValue * (1 - P.trail)) ||
          now - h.opened > P.maxHold;
        if (!exit || orders.length >= cap) continue;
        h.exiting = true;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // --- probe round trips: sell the whole probe once its buy has landed
      for (const [mint] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (!pos) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (!curve || curve.complete || pendingByMint.has(mint) || orders.length >= cap) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        probes.set(mint, true);
      }

      // --- momentum entries
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const [mint, h] of held) {
        exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      }
      if (mainEntries < P.maxMainEntries) {
        for (const mint of traded) {
          if (orders.length >= cap || slotsLeft <= 0 || held.size >= P.maxMain) break;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;
          if (pendingByMint.has(mint) || probes.has(mint) || held.has(mint)) continue;
          const t = tapes.get(mint)!;
          if (t.entered) continue; // one shot per coin
          const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
          if (!signal(t, now, rqSol)) continue;
          const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
          const amount = Math.min(capSol, P.stakeSol, P.maxExposureSol - exposure, free - tx);
          if (amount < P.minBuySol) continue;
          orders.push({
            side: 'buy',
            mint,
            quote_lamports: BigInt(Math.floor(amount * LAMPORTS)),
            max_slippage_bps: P.buySlipBps,
          });
          free -= amount + tx;
          exposure += amount;
          slotsLeft--;
          mainEntries++;
          t.entered = true;
          held.set(mint, { opened: now, peakValue: 0, invested: amount, exiting: false, filled: false });
        }
      }

      // --- guardrail pacing probes (only while eligibility is at risk)
      if (probes.size < 1 && slotsLeft > 0 && firstTime !== null) {
        const pace = Math.min(1, elapsed / P.paceSecs);
        const needCoins = myCoins.size < Math.ceil(P.targetCoins * pace);
        const needFills = myFills < Math.ceil(P.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (P.probeSol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= 1) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (!curve || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < P.probeSol + 2 * tx) break;
            orders.push({
              side: 'buy',
              mint,
              quote_lamports: BigInt(Math.floor(P.probeSol * LAMPORTS)),
              max_slippage_bps: P.buySlipBps,
            });
            probes.set(mint, false);
            free -= P.probeSol + tx;
          }
        }
      }
      return orders;
    },
  };
}
