# Notes

- Bounty: `u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815`
  (deadline 2026-12-17T10:40Z, $2 pool, top 10 beating hold-cash).
- Template `pumpfun-replay` / `pumpfun-forward-6h`, ranked by `net_pnl`;
  10 SOL paper capital, max 5 open positions, orders capped at 1% of a
  curve's real SOL reserve, guardrail = ≥ 0.01 SOL round trip on ≥ 20
  coins and max drawdown ≤ 50%.
- Parameters were chosen by sweeping the kit pilot momentum bot's parameter
  space on the kit dev window (24h dataset) with its local replay engine,
  preferring flat, low-drawdown regions over the single best cell: the
  pilot defaults lost −9.39 SOL there; strict breadth filters
  (≥18 buyers, ≥7 SOL net inflow) with 0.2 SOL stakes and −8%/trailing
  exits flipped it positive. `strategy.ts` is an independent implementation
  of that design (plus a 40-entry cap); on the dev window it reproduces the
  tuned configuration exactly: net +0.283130 SOL, 66 fills, 31 coins,
  33 trips, 11 wins, drawdown 0.70%, 0 rejected, 0 failed; +0.169840 SOL
  at 2× fees. Hold-cash baseline = 0.
- Final scoring runs on the unseen 6 hours after the deadline; dev numbers
  are a sanity check only. Position sizing is deliberately small so a bad
  window bleeds slowly while strong momentum still moves the needle.
- Deterministic: no clock/random/env; vendor shim is the kit SDK verbatim.
