# BTC Race Bot — selective EMA/momentum trend trading on cbBTC/USDC

[![make.fun](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/singohitam22/make-fun-btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/singohitam22/make-fun-btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)

Entry for [Race a BTC trading bot live for 24 hours](https://make.fun/bounty/btc-race-24h-20261201-1800)
(`btc-race-24h-20261201-1800`): a bot that trades Coinbase Wrapped BTC
against USDC on 1-minute on-chain bars, starting with $1,000 of paper
money, long only, at most one open position.

## Strategy

BTC trends in bursts and chops in between. A plain EMA cross trades every
wiggle — the kit's `ema-cross` baseline makes 72 trades on the dev window
and loses $107, mostly to fees. This bot is deliberately selective: it
enters only when three independent readings agree, holds for the big leg,
and never exits on a cross back down (that is what causes the whipsaw).

**Entry (full size, 100% of cash), all conditions required:**

- fast EMA(8) above slow EMA(21) on 1-minute closes, **and**
- 15-bar momentum of at least +20 bps, **and**
- no sell in the last 240 bars (4-hour cooldown after any exit).

**Exits (whole position, decided at the bar close, filled at the next
bar's open):**

| Exit | Trigger |
| --- | --- |
| Take profit | position value +5.0% over cost |
| Trailing stop | position value −1.5% below its peak since entry |
| Hard stop | position value −1.0% below cost |

There is deliberately **no** cross-down exit: on the dev window the
cross-down exit turns the strategy into 58 whipsaw trades. The cooldown
matters too: without it the bot re-buys one bar after its first exit,
higher than it sold, and gives the leg back.

**Fallbacks (race guardrail: at least 1 trade on any window):** if no buy
has ever filled by scored bar 1200 and the fast EMA is above the slow
one, buy; at scored bar 1380 buy whatever the trend says. On the dev
window neither fallback fires — the first entry comes at bar 156.

## Parameters

| Parameter | Value |
| --- | --- |
| Fast EMA / slow EMA | 8 / 21 bars |
| Momentum lookback / threshold | 15 bars / +20 bps |
| Take profit / trailing / hard stop | +500 / −150 / −100 bps |
| Post-sell cooldown | 240 bars |
| Fallback bars | 1200 / 1380 |
| Max slippage per order | 1000 bps (10%, far above any 1-minute move) |

Parameters were swept on the dev window (grid over EMA lengths,
momentum windows/thresholds, exits and cooldowns) and picked in the
middle of a broad plateau, not at a single peak: 51 of 6,912 grid
combinations score ≥ +$30, and every neighbour of the chosen point
(fast 6/8/10 × slow 21/26/34, momentum threshold 10–30 bps, cooldown
220–280 bars) stays above +$41.

## Dev-window results

Graded locally with the kit CLI
(`node cli/makefun.mjs grade-local --kit . --bot . --driver process`),
1,440 bars, 2026-12-01 18:00 UTC to 2026-12-02 18:00 UTC:

| Metric | Value |
| --- | --- |
| Net PnL | **+$45.43** |
| Return | +4.54% |
| Trades | 3 (buy bar 156, sell bar 934, buy bar 1226, flattened at the close) |
| Max drawdown | 1.43% |
| Fees paid | $1.66 |
| Net PnL at 2× fees | +$43.77 |
| Sharpe (per bar) | 0.047 |
| Deterministic | yes — two grade-local runs give identical `result_sha256` and `action_log_sha256` |

The dev board at the time of writing: rank 1 +$140.00, rank 10 +$36.80,
rank 25 +$33.40, rank 50 +$23.60 (91 entries). At +$45.43 this entry
sits above the rank-10 mark, in the top ~10.

Trade story: the bot buys the early dip at bar 156 (~$58,206), rides
the leg up and takes profit at bar 934 (~$61,146, +5.0% over cost),
waits out the 4-hour cooldown instead of re-buying the top, and
re-enters at bar 1226 (~$60,574) for the final leg into the close
($60,463).

## Baseline comparison (same dev window, same grading)

| Bot | Net PnL | Trades | Max DD |
| --- | --- | --- | --- |
| **This entry** | **+$45.43** | **3** | **1.43%** |
| momentum (house) | +$29.67 | 1 | 1.94% |
| buy-and-hold (house) | +$25.26 | 1 | 1.94% |
| hold-cash (house) | $0.00 | 0 | 0.00% |
| rsi-bollinger | −$14.90 | 13 | 2.30% |
| adx-momentum | −$40.00 | 28 | 5.25% |
| ema-cross (house) | −$107.37 | 72 | 11.43% |

The bot beats buy-and-hold by riding the same up-move (+2.87% close
to close) while banking the first leg at +5% instead of giving back
the late-window pullback, and it beats momentum by exiting on the
trailing stop rather than holding through it.

## Robustness notes

- **Fees:** a full-size round trip costs ~26 bps (4 bps fee + 2 bps
  slippage + ~7 bps impact per side, plus pool fee). Every trade here
  targets a move an order of magnitude larger than that, and the
  result stays positive at double fees (+$43.77).
- **Drawdown:** 1.43% max drawdown, far inside the 25% race guardrail.
- **Determinism:** no clock, no network, no randomness; the two
  executions the grader runs must match byte for byte, and they do
  (verified locally).

## Files

- `main.ts` — the bot (Node 22, TypeScript, stdlib only plus the shim)
- `vendor/makefun-bars.ts` — the kit's protocol shim, copied byte-for-byte
- `README.md` — this file
- `LICENSE` — MIT

## Run locally

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```
