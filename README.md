# Pump.fun 6H Paper Sprint — Selective Momentum Bot

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/zalana28/pump-sprint-dec15/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/zalana28/pump-sprint-dec15/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

A deterministic paper-trading bot for make.fun's `pumpfun-replay` template
(`pumpfun-forward-6h`, ranked by `net_pnl`), entered in the
[Pump.fun 6H Paper Sprint (Dec 15)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815).
Paper money only — no real funds are traded.

## Strategy

The bar is beating hold-cash (net PnL > 0 after every fee) while meeting the
guardrail of a ≥ 0.01 SOL round trip on at least 20 coins, so the bot trades
rarely and small:

- **Entry** — a curve's last 30 slots must show broad, accelerating buy
  pressure: ≥ 7 SOL net inflow, 12+ buys from 18+ distinct wallets, price up
  5–150% across the window and within 5% of the window high, on a curve at
  least 500 slots old with 8–60 SOL of real reserves. One entry per coin,
  ever; at most 0.2 SOL per position (further clipped by the harness's
  1%-of-real-reserve order cap), 5 positions and 1.5 SOL exposure at once,
  40 momentum entries maximum over the run.
- **Exit** — mechanical and tight: −8% stop against cost, an 8% trailing
  stop once the position has been +4%, or 300 slots held, whichever first.
- **Guardrail pacing** — if distinct coins traded lag a 22-coin pace over
  the first 4 hours, tiny 0.01 SOL probe round trips on liquid curves keep
  the run eligible without risking size on weak signals.

Deterministic by construction: no clock, no randomness, no environment
reads — the grader's two executions produce byte-identical action logs.

## Layout

- `main.ts` — entrypoint the grader runs (`node /bot/main.ts`)
- `strategy.ts` — the strategy
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte for byte

## Local check

Backtested offline on the kit's dev window with the kit's local replay
engine: **net +0.283 SOL, 66 fills, 31 coins, 33 round trips, max drawdown
0.70%**, and still positive (+0.170 SOL) at double fees — versus 0 SOL for
the hold-cash baseline. The final window is unseen future chain data, so
this is a sanity check, not a promise.

## License

MIT — see [LICENSE](LICENSE).
