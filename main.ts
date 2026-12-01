// btc-race-24h-20261201-1800 — a selective EMA/momentum trend bot for cbBTC/USDC.
//
// Idea: BTC trends in bursts and chops in between. A plain EMA cross trades
// every wiggle (the kit's ema-cross baseline makes 72 trades and loses
// $107 on the dev window, mostly fees). This bot only enters when three
// independent readings agree — fast EMA above slow EMA, a 15-bar momentum
// of at least +20 bps, and no sell in the last 240 bars — then holds for
// the big leg and exits on a take-profit, a trailing stop, or a hard stop.
// It never exits on a cross back down: that is what causes the whipsaw.
//
// Exits (all measured on the position's value against its cost, at the bar
// close; the fill lands at the next bar's open):
//   - take profit  +5.0% over cost
//   - trailing stop  1.5% below the peak value since entry
//   - hard stop     1.0% below cost
// After any sell the bot waits 240 bars (4 hours) before it may buy again:
// on the dev window the first re-entry right after an exit buys back
// higher than the exit and loses the leg, so the pause is worth more
// than the missed minutes.
//
// Fallbacks keep the race guardrail (at least 1 trade) satisfied on any
// window: if no buy has ever filled by scored bar 1200 and the fast EMA
// is above the slow one, buy; at scored bar 1380 buy whatever the trend
// says, so a flat window still produces a trade.
//
// Determinism: the bot is a pure function of the bars it has been sent.
// No wall clock, no network, no files, no Math.random. EMAs are plain
// floating-point recurrences over integer closes, so two runs on the same
// data produce byte-identical replies.
//
// Protocol: agent-fun/bars-replay/v1, spoken through the kit's shim
// (vendored byte-for-byte under vendor/). One asset, CBBTC, long only,
// full-size entries (100% of cash), at most one open position.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// --- strategy parameters (swept on the dev window; picked mid-plateau) ---
const FAST_LEN = 8; // fast EMA length, in bars
const SLOW_LEN = 21; // slow EMA length, in bars
const MOM_N = 15; // momentum lookback, in bars
const MOM_MIN_BPS = 20; // minimum 15-bar momentum to enter, in bps
const TAKE_PROFIT_BPS = 500; // exit when value is +5.0% over cost
const TRAIL_BPS = 150; // exit when value falls 1.5% below its peak since entry
const HARD_STOP_BPS = 100; // exit when value falls 1.0% below cost
const COOLDOWN_BARS = 240; // bars to wait after a sell before buying again
const FALLBACK_BAR = 1200; // no filled buy yet + fast EMA above slow -> buy
const LAST_RESORT_BAR = 1380; // no filled buy yet -> buy whatever the trend says
const MAX_SLIPPAGE_BPS = 1000; // 10%: far above any 1-minute move, so a
// fill is essentially never rejected for slippage, while a flash-crash
// gap still cannot fill us at a crazy price.

// --- running state (all derived from the batches received) ---
let closes: number[] = [];
let emaFast = 0;
let emaSlow = 0;
let haveEma = false;
let peakValue = 0n; // peak position value since the current entry, quote units
let lastSellBar = -100000; // scored-bar index of the last sell fill
let everBought = false; // any buy has ever filled in this run
let scoredBars = 0; // index of the scored bar being answered (0-based)

function emaAlpha(len: number): number {
  return 2 / (len + 1);
}

// The 15-bar momentum of the latest close, in bps, rounded. Null until
// MOM_N bars of history exist.
function momentumBps(close: number): number | null {
  if (closes.length <= MOM_N) return null;
  const ref = closes[closes.length - 1 - MOM_N];
  return Math.round((close / ref - 1) * 10000);
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    const bar = state.latest.get(SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c);

    // Fold in the fills of the orders decided on the previous batch: they
    // landed at this bar's open. A buy starts the peak tracker; a sell
    // that empties the position starts the cooldown clock.
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
      if (fill.side === 'buy') {
        everBought = true;
        const pos = state.positions.get(SYMBOL);
        if (pos !== undefined) peakValue = state.value(SYMBOL, pos.qty);
      } else if (fill.side === 'sell') {
        if (!state.positions.has(SYMBOL)) lastSellBar = scoredBars;
      }
    }

    // Update the trend readings with this bar's close.
    closes.push(close);
    if (!haveEma) {
      emaFast = close;
      emaSlow = close;
      haveEma = true;
    } else {
      emaFast += emaAlpha(FAST_LEN) * (close - emaFast);
      emaSlow += emaAlpha(SLOW_LEN) * (close - emaSlow);
    }

    // Warm-up batches build history only; trading on them is rejected.
    // They do not count toward the scored-bar index.
    if (state.warmingUp) return [];
    const myBar = scoredBars;
    scoredBars++;

    const pos = state.positions.get(SYMBOL);
    const trendUp = emaFast > emaSlow;
    const mom = momentumBps(close);

    if (pos === undefined) {
      // Flat: enter only on a confirmed trend, and only after the
      // post-sell cooldown has elapsed.
      if (myBar - lastSellBar < COOLDOWN_BARS) return [];
      let buy = false;
      if (trendUp && mom !== null && mom >= MOM_MIN_BPS) buy = true;
      if (!everBought && myBar >= FALLBACK_BAR && trendUp) buy = true;
      if (!everBought && myBar >= LAST_RESORT_BAR) buy = true;
      if (!buy) return [];
      if (state.cash < 1000000n) return []; // below the 1 USDC minimum
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }

    // In a position: maintain the peak, then test the three exits.
    const value = state.value(SYMBOL, pos.qty);
    if (value > peakValue) peakValue = value;
    const cost = pos.cost;
    const takeProfit = (value * 10000n) / cost >= BigInt(10000 + TAKE_PROFIT_BPS);
    const trailing = (value * 10000n) / peakValue <= BigInt(10000 - TRAIL_BPS);
    const hardStop = (value * 10000n) / cost <= BigInt(10000 - HARD_STOP_BPS);
    if (!takeProfit && !trailing && !hardStop) return [];
    return [{ side: 'sell', symbol: SYMBOL, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
  },
});
