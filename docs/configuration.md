# Configuration

There are three places to configure Curvewatch: the relay's environment, build variables for the
dashboard, and the Settings dialog in the dashboard itself.

## Relay environment

The relay reads these variables at start. `.env.example` lists them with their defaults. Copy it to
`.env` and `npm run dev`, `npm run relay` and `npm start` load it (through Node's
`--env-file-if-exists`); variables already set in the shell win. `docker compose` reads the same
`.env` file for the values in `docker-compose.yml`.

| Variable                       | Default                                   | What it does                                                                                                                                                                                                             |
| ------------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `HOST`                         | `127.0.0.1`                               | Interface to listen on. With Docker Compose, the host interface the container is published on; inside the container the relay always listens on `0.0.0.0`.                                                               |
| `PORT`                         | `8787`                                    | Port for the websocket, the JSON-RPC proxy, `/healthz` and the dashboard. With Docker Compose, the host port.                                                                                                            |
| `UPSTREAM_WS`                  | `wss://api.mainnet-beta.solana.com` twice | Comma-separated websocket URLs. Each entry is one upstream connection; every subscription is made on all of them and each transaction is forwarded once. Repeating a URL opens a second connection to the same endpoint. |
| `UPSTREAM_HTTP`                | `https://api.mainnet-beta.solana.com`     | HTTP JSON-RPC endpoint for account reads.                                                                                                                                                                                |
| `ALLOWED_ORIGINS`              | `*`                                       | Comma-separated origins allowed to use `/rpc`, for example `https://monitor.example.com`. Requests without an `Origin` header (scripts, the recorder) are always allowed.                                                |
| `MAX_CLIENTS`                  | `100`                                     | Websocket clients served at once. Further connections get `503`.                                                                                                                                                         |
| `MAX_SUBSCRIPTIONS_PER_CLIENT` | `64`                                      | `logsSubscribe` calls one client may hold. The dashboard uses one plus one per tracked pool.                                                                                                                             |
| `HTTP_RATE_PER_SECOND`         | `10`                                      | JSON-RPC requests per second per client address, with bursts up to three times that.                                                                                                                                     |
| `SERVE_DIR`                    | none                                      | Serve a built dashboard from this directory. Same as `--serve dist`.                                                                                                                                                     |
| `TRUST_PROXY`                  | `false`                                   | Set to `true` behind a reverse proxy, so rate limits apply to the client address in `X-Forwarded-For` and not to the proxy. Leave it off when the relay is reachable directly, or clients can pick their own address.    |

RPC keys belong in `UPSTREAM_WS` and `UPSTREAM_HTTP`. They stay on the server; browsers see only
`/rpc`.

## Build variables

Read by Vite when building or running the dev server.

| Variable              | Default                                    | What it does                                                                                                                                          |
| --------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BASE_PATH`           | `/`                                        | Path the dashboard is served under, for example `/pumpfun-monitor/` on GitHub Pages.                                                                  |
| `VITE_RELAY`          | `on`                                       | Set to `off` for static hosting with no relay next to the page. The Relay option disappears from Settings and first visits open the recorded session. |
| `VITE_DEFAULT_SOURCE` | `relay`, or `replay` when `VITE_RELAY=off` | Source a first visit starts with: `relay` or `replay`. A visitor's own choice in Settings is remembered and wins.                                     |

## Recorder

`scripts/record.ts` writes a replay file from live traffic:

```sh
node scripts/record.ts --seconds 240 --out recordings/session.ndjson.gz
```

| Option               | Default                        | What it does                                                                                            |
| -------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `--seconds`          | `240`                          | Length of the recording.                                                                                |
| `--out`              | `recordings/session.ndjson.gz` | Output file, gzipped NDJSON.                                                                            |
| `--gateway`          | `https://ipfs.io/ipfs/`        | IPFS gateway for metadata files.                                                                        |
| `--endpoint`         | host of `RPC_WS`               | Label shown in the replay bar as where the session was recorded.                                        |
| `RPC_WS`, `RPC_HTTP` | api.mainnet-beta.solana.com    | Endpoints to record from. Point them at a running relay to record through its two upstream connections. |

To publish a recording in the dashboard, put it in `public/replay/` and point the Recording URL in
Settings (or `REPLAY_SOURCE` in `src/core/settings.ts`) at it.

## Settings dialog

The dashboard stores everything below in the browser's `localStorage` under
`curvewatch.settings.v1`. You can reset it from Settings, Display and pools.

### Data source

- **Relay**: the relay serving this page, at `./rpc`. Shown only when the build has a relay.
- **Your RPC endpoint**: a websocket and an HTTP URL the browser connects to directly. The endpoint
  must accept connections from web pages; `api.mainnet-beta.solana.com` does not.
- **Recorded session**: plays a recording through the same engine, at 1, 2, 4 or 8 times speed.

### Alerts

You can switch each rule off and, where it makes sense, limit it to the watchlist. Alerts appear in
the bell menu, as a toast on the page, and optionally as browser notifications and a short sound.
The same rule fires at most once per coin per cooldown (120 seconds by default).

| Rule            | Fires when                                                                                                                                                      | Defaults                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Volume spike    | Volume in the window is at least `minimum` SOL and `multiple` times the coin's average per window over the baseline. A coin needs two windows of history first. | 60 s window, 25 SOL, 4×, 10 min baseline, all coins |
| Trade burst     | At least `minimum` trades in the window                                                                                                                         | 60 trades in 30 s, all coins                        |
| Large trade     | One trade of at least the size                                                                                                                                  | 15 SOL, all coins                                   |
| Dev selling     | The creator has sold at least this share of what they bought                                                                                                    | 50%, watchlist                                      |
| Near graduation | Bonding curve progress crosses the threshold                                                                                                                    | 90%, all coins                                      |
| Migration       | A coin moves to its PumpSwap pool                                                                                                                               | all coins                                           |
| Liquidity drop  | Pool liquidity falls by the percentage within the window                                                                                                        | 20% in 5 min, all pools                             |
| Watched wallet  | A wallet on the watchlist trades at least the size                                                                                                              | any size                                            |
| Launch match    | A new coin's name or symbol contains a keyword, or a watched wallet creates a coin                                                                              | off                                                 |

### Watchlist

Coins and wallets, added with the star buttons or pasted as addresses. The watchlist exports to and
imports from a JSON file (`curvewatch-watchlist` format), so it can move between browsers.

### Display and pools

- Values in USD or SOL (also in the top bar).
- Coin images on or off. Images and metadata load from wherever each creator hosted them.
- IPFS gateway used for `ipfs://` and gateway URLs in metadata.
- Pools: how many PumpSwap pools to track at once (40 by default) and whether the pool scout looks
  for busy pools every 30 minutes.
