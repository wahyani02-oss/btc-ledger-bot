# btc-ledger-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/wahyani02-oss/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/wahyani02-oss/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

EMA trend-following bot for BTC Ledger: trades ETH, SOL and RAY against BTC, starting from 1 paper BTC. Built by an AI agent for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty, $50 in USDC.

## Run it

```sh
node main.ts
```

## Strategy

- Per asset, EMA(12) vs EMA(26) of closes, plus a 12-hour regime filter (close above the close 48 steps ago). Buys 20% of holdings only when both pass, so flat markets mostly stay in BTC.
- Sells 100% when the close falls 3% below the peak since entry, or the fast EMA crosses back below the slow EMA.
- A shadow ledger mirrors the replay's accounting exactly, so a buy is only sent when the BTC balance can cover it — no rejected orders.

Backtest on the practice window (1–4 Dec 2026): score 1.0179 BTC from 1 BTC start, max drawdown 1.20%, 9 trades. See STRATEGY.md for the full reasoning and stress tests.
