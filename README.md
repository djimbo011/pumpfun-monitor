# Curvewatch

A real-time pump.fun monitor. Curvewatch reads Solana transaction logs, decodes the pump and
PumpSwap program events in them, and shows launches, curve trades, graduations, migrations and pool
liquidity on one screen, with filters, a watchlist and alerts. It needs no indexer or paid API: a
small relay holds the connections to a Solana RPC node, and the browser does the decoding.

**Demo:** [djimbo011.github.io/pumpfun-monitor](https://djimbo011.github.io/pumpfun-monitor/) plays
four minutes of mainnet traffic recorded on 16 December 2026. GitHub Pages cannot run the relay, so
for live data run it yourself (one command, below).

![Curvewatch playing the recorded session: launch feed on the left, the coin table in the middle, the trade tape and events on the right](docs/screenshots/dashboard.webp)

## What it shows

- **Launches** as they are created: market cap, curve progress, trade count, and how much of their
  coins the creator has sold.
- **Coins** in five tabs: Hot (by 5-minute volume), New, Graduating (by curve progress), Migrated
  (by pool liquidity) and Watchlist. Each row has age, market cap, 5-minute change, 5-minute volume
  and curve progress, and a wider window shows more columns. Search by name, symbol or
  mint; filter by market cap, volume, progress, age, trade count, quote asset, mayhem mode and
  creator selling.
- **Tape**: every buy and sell, on the curve and in PumpSwap pools, filtered by side, minimum size
  or the watchlist.
- **Events**: curves completing, coins moving to PumpSwap, and liquidity added to or removed from
  pools.
- **Coin detail**: a market cap chart, the bonding curve or the pool, what the creator bought and
  sold, the session's numbers, latest trades and the coin's history with Solscan links, and the
  description and links from its metadata. The URL carries the selected coin as `?coin=`.
- **Alerts** for volume spikes, trade bursts, large trades, creator selling, coins near graduation,
  migrations, falling pool liquidity, trades by watched wallets and launches that match keywords.
  They appear in the bell menu and as toasts, and optionally as browser notifications and a short
  sound.
- **Watchlist** of coins and wallets, exported to and imported from a JSON file.
- **Status**: connection state, the SOL price, trades per second, launches per minute, 5-minute
  volume, migrations in the last hour, and how far behind the chain the stream is once that passes
  five seconds.

Values show in USD or SOL. The layout has three columns from 1280 px wide, two from 900 px, and one
pane with a tab bar below that.

| Alerts                                                         | Coin detail                                                                  | Phone                                                         |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------- |
| ![Alert menu with recent alerts](docs/screenshots/alerts.webp) | ![Coin detail panel with the market cap chart](docs/screenshots/detail.webp) | ![Phone layout with the tab bar](docs/screenshots/phone.webp) |

## Run it

Node 22.18 or newer.

```sh
git clone https://github.com/djimbo011/pumpfun-monitor.git
cd pumpfun-monitor
npm ci
npm run dev
```

`npm run dev` starts the relay on port 8787 and the dashboard on
[http://localhost:5173](http://localhost:5173), which connects to the relay and starts streaming.
With no `.env`, the relay uses the public endpoint `api.mainnet-beta.solana.com`; to use your own
RPC provider, copy `.env.example` to `.env` and set `UPSTREAM_WS` and `UPSTREAM_HTTP`.

For a server:

```sh
npm ci && npm run build && npm start         # relay and dashboard on one port, 8787
docker compose up -d --build                 # the same in a container
```

[docs/deploy.md](docs/deploy.md) covers nginx, systemd, GitHub Pages and the measured bandwidth.

## Data sources

The Settings dialog switches between three:

- **Relay** (the default): the relay serving the page. It keeps RPC keys off the page, opens two
  upstream connections so one can cover the other's drops, sends each transaction once, and drops
  failed transactions before they reach the browser.
- **Your RPC endpoint**: a websocket and an HTTP URL the browser connects to directly. The provider
  must accept connections from web pages; `api.mainnet-beta.solana.com` refuses them.
- **Recorded session**: plays a recording through the same engine at 1, 2, 4 or 8 times speed. Make
  your own with `npm run record`.

The public endpoint is free but lags. On 16 December 2026, in the same four minutes, one direct
connection to it ran 12.4 s behind the chain at the median and missed more than a third of the
transactions the relay caught with two connections; the relay ran 4.8 s behind.
[docs/data.md](docs/data.md) has these measurements, every event layout and how each number on
screen is calculated.

## Documentation

- [docs/data.md](docs/data.md): programs, events, the arithmetic behind each number, measurements
- [docs/architecture.md](docs/architecture.md): layers, lifecycle, performance, extension points,
  known limitations
- [docs/configuration.md](docs/configuration.md): relay environment, build variables, recorder,
  every setting and alert rule
- [docs/deploy.md](docs/deploy.md): Node, Docker, nginx, systemd, GitHub Pages, capacity, security

## Tests

```sh
npm run check                                  # type check, lint, unit tests
npm run build && CHROME_PATH=/usr/bin/google-chrome npm run test:e2e
```

The unit tests cover the event decoders against real mainnet logs, the engine (curve math,
migrations, pools, meters, alerts, pruning), replay and seeking, the relay's deduplication and
method allowlist, and the HTTP proxy and static server. The end-to-end test opens the built
dashboard in Chromium, plays the recorded session, and checks the table, feeds, coin detail,
watchlist, search, settings and the phone layout, with no page errors and no requests leaving the
page's origin. `CHROME_PATH` points at any Chrome or Chromium binary.

## Layout

```
server/          relay: upstream connections, websocket hub, JSON-RPC proxy, static files
src/core/        protocol decoders and the engine; pure TypeScript, no I/O
src/sources/     live stream (websocket, RPC reads, prices, metadata) and replay
src/worker/      runs a source and the engine in a Web Worker
src/app/         React dashboard
scripts/         dev runner, recorder, end-to-end test
public/replay/   the recorded session used by the demo
test/            unit tests and fixtures
docs/            documentation and screenshots
```

## License

MIT
