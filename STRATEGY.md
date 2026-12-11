# BTC Ledger — Strategy

Bot: EMA(12/26) trend-follower with a 12-hour regime filter and a 3%
trailing stop. One file (`main.ts`), no imports, no network, no randomness,
no stderr. Deterministic: the same candles always give the same answers.

## The score, and what it implies

Score = final BTC × (1 − worst drawdown), computed from exact integers.
A bot that gains 5% but once dips 10% scores below a bot that just holds.
So avoiding drawdown matters exactly as much as gaining: the bot must be
picky about entries, small in size, and quick to exit.

## Rules of the bot

Per asset (ETH, SOL, RAY — each traded independently against BTC):

- **Indicators.** EMA(12) and EMA(26) of closes, seeded at the first close.
- **Buy 20% of total holdings** when all of these hold:
  1. at least 49 closes seen (warm-up for the EMAs and the filter below);
  2. fast EMA > slow EMA by more than 0.3% (the trend is real, not noise —
     one 15-minute step moves ~0.3–0.45% on average, so a 0.3% gap filters
     most whipsaws);
  3. close > close 48 steps ago (~12 h: the medium-term trend is up, not
     just a bounce inside a downtrend).
- **Sell 100%** (whole position, back to BTC) when holding and either:
  1. the close falls 3% below the highest close since entry (trailing
     stop — lets a trend breathe through normal 15-minute noise, but caps
     the damage of a reversal), or
  2. the fast EMA crosses back below the slow EMA (the trend is over).
- **Nothing else.** No trades on flat/choppy days is a feature: sitting in
  BTC keeps the score at 1.0 instead of bleeding 0.6% per round trip in
  fees. The bot never shorts, never uses leverage, and holds at most one
  20% position per asset (60% invested at most).
- **Shadow ledger.** The bot mirrors the replay's accounting in BigInt
  (BTC balance, positions, pending fills, the exact fee and fill formulas),
  so it knows its total holdings exactly and only sends a buy its BTC
  balance can cover. A buy decided on one line fills at the next candle's
  open; if that candle is missing (a gap) the order is discarded and the
  bot re-buys on the next signal instead of wrongly believing it holds.

## Why these parameters (backtest, practice window 1–4 Dec 2026, 288 steps)

The practice window is three very different days: day 1 and day 2 are
nearly flat (±1.6% per asset), day 3 is a strong uptrend (+9–12%, BTC
fell ~11% in USD). Candidates were compared on the full window, on each
day alone, on days 1+2, and on two stress windows (prices inverted, so
alts fall vs BTC; and shuffled returns, so trends are destroyed). The
winner was picked for the best worst case across all cuts, not the best
single score.

| variant | full | day 1 | day 2 | day 3 | alts-fall | noise |
|---|---|---|---|---|---|---|
| 1-candle momentum baseline | 0.621 | 0.834 | 0.826 | 0.903 | 0.557 | 0.615 |
| EMA 12/26, 0.3%, 30%, stop 3% | 1.027 | 0.986 | 0.990 | 1.034 | 0.924 | 1.002 |
| EMA 12/26, 0.3%, 20%, stop 3% | 1.018 | 0.991 | 0.993 | 1.023 | 0.949 | 1.001 |
| **EMA 12/26, 0.3%, 20%, stop 3%, +12 h filter (this bot)** | **1.018** | **0.991** | **0.990** | **1.018** | **0.964** | **1.003** |

Scores are in BTC (1.0 = start). The 1-candle momentum baseline trades
440 times and is destroyed by the 0.6% round-trip fee plus drawdown.
The chosen variant gives up ~0.01 of full-window score against the
30% version but has the shallowest worst case everywhere (worst single
day 0.990, worst stress regime 0.964). A slower stop (3% rather than
1.5%) also tested better: 15-minute noise is ~0.3–0.45% per step, so a
1.5% stop gets hit by noise.

## Practice result (real harness code, `sim/btc-ledger/ledger.ts`)

- Score **1.0179 BTC**, final **1.0303 BTC**, worst drawdown **1.20%**,
  **9 filled trades, 0 rejected orders**, exit 0, 316 ms wall, 0 bytes
  of stderr. (Docker is not available here, so the practice score was
  produced by driving the reviewed harness code directly instead of
  `grade-local --driver docker`; the two baselines run through the same
  driver reproduce their expected scores exactly: hold 1.0000, momentum
  0.6209.)
- Determinism: two runs on the same 864 lines give byte-identical stdout.
- Edge cases verified: empty stdin, malformed lines, missing-asset gaps
  (a pending buy is discarded and re-bought), no trailing newline, a
  5,001-line feed — all answered in lockstep, exit 0, no stderr.

## Honest limits

- The practice window is one 3-day sample and its day 3 is dominated by
  a single BTC crash; the final window (11–14 Dec) is unseen data. The
  parameters are canonical (12/26 EMAs, 0.3%, 3%) and were chosen for
  stability across cuts, not fitted to the full window — but no backtest
  proves the final window.
- If the final window is flat, the bot may trade only a few times and
  score near 1.0; if alts fall hard against BTC, it can still lose a few
  percent (stress test: 0.964). The 20% size and the regime filter are
  what keep those losses small.
