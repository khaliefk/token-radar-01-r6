# Token Launch Radar · radar-7

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r6/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r6/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Entry for make.fun's [token-radar-01](https://make.fun/c/token-radar-01) bounty: a dashboard that finds DeFi protocols which record no token yet, ranks them by the value a token would plausibly carry today, and gives a concrete farm plan for each one.

## The board

The sealed snapshot holds 758 protocols. The entry sorts them into three groups and shows its work for each:

- **198 ranked** — no token recorded and clean under the house screens: the 40 watchlist protocols, 20 adjacent ones above the $50M floor that the watchlist's parent rule leaves out, and 138 early ones below the floor. This is the board, ranked by implied value.
- **416 live** — a token is already recorded, so there is nothing to launch. The 128 with a market cap are the priced training set.
- **144 set aside** — no token recorded, but each fails a clean-subject screen (category class 103, wrapped/staked name 16, exchange name 14, version marker 11), so ranking it would double-count a token that trades.

Every ranked row carries an implied value, a p8-p92 value band drawn on a log scale, and an 8-step farm plan where every step states its cost and its time.

## The model (radar-7)

```
log value = intercept + 0.51·ln(TVL)
  + category offset (empirical Bayes, cap ±0.20)
  + chain-breadth band offset (empirical Bayes, cap ±0.12)
  + Ethereum-first offset (median difference, shrunk, cap ±0.32)
  + growth coef · clamp(change_7d, -60, 120)/100
  + age premium · trapezoid(age)
  + age-size · trapezoid(age) · (ln TVL - ln $32.6M)
  + category age slope · trapezoid(age)
  + age-momentum · g · trapezoid(age)
```

Coefficients are fitted by median backfitting on the 128 priced protocols. The age trapezoid is zero under 90 days listed, full at 180-300 days, and gone by 480 days.

radar-6 (the previous entry) stopped at the flat age premium. radar-7 adds the last three terms: the premium fades for the largest protocols, differs by category, and is partly undone when TVL is already surging.

Leave-one-out, refit per fold (n=128):

| Metric | radar-7 | radar-6 |
| --- | ---: | ---: |
| Spearman | 0.5574 | 0.5173 |
| Kendall tau | 0.3984 | 0.3679 |
| Median APE | 0.8056 | 0.8197 |
| Mean \|log error\| | 1.4693 | 1.5199 |
| Band coverage | 0.7891 | 0.7734 |
| Band median width | 81.1× | 84.1× |

Paired bootstrap against radar-6 (2,000 resamples): P(radar-7 better) 98.6%, median Spearman difference +0.0381, 90% interval [+0.0082, +0.0796]. Ranking by TVL alone scores 0.4385.

The dashboard's Model tab refits both models in the browser from the priced set shipped in `data.js`, re-derives every board value (largest deviation 0.000% against a 0.05% tolerance), and offers a sandbox that refits radar-7 under different caps.

## Farm plans

Each plan is built from the protocol's own facts: its cheapest usable chain, its category's core action (supply and borrow for lending, swap and LP for a DEX, a basis trade for basis trading, and so on), and working capital scaled by tier ($45-$150). The eight steps cover verification, wallet setup, the core position, a second action for breadth, weekly upkeep, the off-chain half, claiming, and a clean wind-down that ends with revoking approvals.

## Layout

- `main.ts` — reads the snapshot, fits the model, writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json`.
- `lib/model.ts` — screens, features, median-backfitting fit, leave-one-out metrics, paired bootstrap, bands.
- `lib/farm.ts` — the farm-plan generator.
- `dashboard/` — `index.html`, `app.css`, `app.js`: board with search/filter/sort, a detail drawer with the value build-up and farm plan, Live and Set-aside tabs, and the Model tab.
- `screenshots/` — 4 captures at 1440×900: board, detail, filtered, model.
- `vendor/makefun-board.ts` — make.fun's dossier library, copied from the starter kit.

## Run

Node 22, standard library only, deterministic (two runs write identical bytes):

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

## License

MIT. See [LICENSE](LICENSE).
