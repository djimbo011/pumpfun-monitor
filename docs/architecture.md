# Architecture

Curvewatch turns Solana log notifications into per-coin state and draws it four times a second.
You can test each layer on its own, and no layer knows how the others move data.

```
 Solana RPC: websocket logsSubscribe + HTTP account reads
   │
   │   optional: server/ relay (one set of upstream connections for every browser,
   │             failed transactions and non-event lines dropped, RPC keys stay on the server)
   ▼
 src/sources/   LiveStream (socket, RPC client, prices, metadata) or ReplayStream (recording)
   │            both produce EngineInput: tx | price | account | metadata
   ▼
 src/core/      protocol decoders → Engine (state, meters, alerts) → views (Snapshot)
   │            pure TypeScript, no I/O, no clock
   ▼
 src/worker/    EngineHost in a Web Worker: runs the source and the engine, posts snapshots
   │            every 250 ms (every second while the tab is hidden)
   ▼
 src/app/       React UI: renders snapshots, sends commands (settings, select, seek, ...)
```

## Layers

### `src/core/protocol`

Decoders for the nine pump and PumpSwap events (see [data.md](data.md)), base58, program derived
addresses, and account layouts (bonding curve, pool, Metaplex metadata, token accounts). Layouts are
tables, not hand-written readers, so a new field is one line.

### `src/core/engine`

`Engine` holds the state: coins, pools, the launch list, three tapes (all trades, large trades,
watched coins and wallets), recent happenings and the alert log. It never reads a clock or the
network. Every method takes `now`, which is wall time when live and recording time during a replay;
that is what makes replays deterministic and the engine tests short.

- **Coins** keep curve reserves, phase (curve, complete, migrated), counts, volume in 10-second
  buckets for the last hour, creator holdings, up to 5,000 distinct traders and a ring of recent trades.
- **Pools** keep reserves, liquidity history in 30-second buckets and the coin they belong to.
- **Meters** count transactions and trades per second over 10 seconds, launches per minute over five
  minutes, migrations in the last hour, and the median delay between a trade's block time and its
  arrival.
- **Alerts** evaluate the rules on every launch, trade, migration and liquidity change, with a
  cooldown per coin and rule. The engine hands each new alert to the UI once, as `fresh`.
- **Views** (`views.ts`) build the snapshot: filtered and sorted table rows (150 at most), the launch
  feed, the tape (120 at most), happenings, alerts and the selected coin's detail.

Memory is bounded: the engine drops a coin idle for 20 minutes unless it is watched or on screen,
keeps at most 6,000 coins, and stops tracking a pool after an idle hour.

### `src/sources`

A source feeds `EngineInput`s into the engine and reports a `StreamStatus`.

`LiveStream` opens one websocket (`SolanaSocket`) with a `logsSubscribe` for the pump program and
one per tracked pool. The socket reconnects with backoff, resubscribes after a reconnect, treats 30
silent seconds as a dead connection, and counts gaps and missed slots. An HTTP client with a request
queue reads accounts (`getMultipleAccounts`) for coins and pools the logs do not describe. Prices come
from Jupiter every 30 seconds, and metadata JSON through the IPFS gateway, three requests at a time,
for the coins on screen.

`ReplayStream` downloads a recording (gzipped NDJSON: a header line, then one timestamped input per
line), and feeds it on the recording's clock. It can pause, change speed (1, 2, 4 or 8 times) and
seek. Seeking backwards resets the engine and replays from the start up to the new position, with
alerts raised during the catch-up marked as seen.

`scripts/record.ts` produces recordings by running a `LiveStream` and writing every input it
receives.

### `src/worker`

`EngineHost` owns the source and the engine inside a Web Worker, so decoding and view building never
block scrolling or input. It answers a small command protocol (`src/worker/protocol.ts`): `init`,
`settings`, `select`, `visibility`, `restart`, `replay`, `seek`, `clearAlerts`. Every second it
prunes, refreshes prices and pools, and loads metadata for the coins the user can see.

### `src/app`

React 19. `useEngine` starts the worker and keeps the latest snapshot; components render it and
never compute market data themselves. Settings live in `localStorage` and go to the worker whenever
they change. The layout has three widths: three columns from 1280 px, two columns from 900 px, and a
single pane with a tab bar below that.

### `server/`

The relay is a Node process that serves two endpoints and, optionally, the built dashboard:

- `/rpc` websocket: `logsSubscribe` and `logsUnsubscribe` with a single address. The relay
  subscribes to each address once per upstream connection, however many browsers ask for it. With
  two upstream connections (the default) it forwards a transaction once, from whichever connection
  delivers it first, and drops failed transactions and log lines without events before they reach a
  browser. A browser that cannot keep up loses messages, and the relay disconnects it after 2,000
  in a row.
- `/rpc` HTTP: JSON-RPC proxy for `getMultipleAccounts`, `getAccountInfo`, `getHealth` and `getSlot`
  only, rate limited per client address.
- `/healthz`: upstream connection states, client and topic counts, forwarding counters.

## Lifecycle

1. The page loads settings from `localStorage` and starts the worker with them.
2. The worker builds the source named in the settings and starts it.
3. Inputs flow into the engine as they arrive; a snapshot goes to the page every 250 ms.
4. Changing the source in Settings stops the old source, clears the engine and starts the new one.
   Changing anything else updates the engine in place.
5. Hiding the tab slows snapshots to one a second; the stream and alerts keep running.

## Performance

Measured by replaying the published 240-second recording of 16 Dec 2026 (19,624 transactions,
530 coins) through the engine as fast as possible, with Node 22 on the VPS that recorded it. The VPS
is shared and busy, so the table gives the results of two runs:

| What                                                | Measured                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------- |
| Decoding and applying transactions                  | 5,756 and 5,483 per second on one core; live traffic is 50 to 100 per second |
| Building a snapshot (table, feeds, alerts)          | 3.1 and 1.7 ms                                                               |
| Snapshot size                                       | 200 KB as JSON, posted four times a second                                   |
| Node heap at the end, the parsed recording included | 90 and 83 MB                                                                 |
| Dashboard bundle                                    | 312 KB JavaScript (98 KB gzipped) plus a 91 KB worker                        |

The browser's main thread only renders. The views cap the table at 150 rows and the tape at 120
instead of virtualizing them, which keeps the DOM small without a windowing library.

## Extension points

- **A new event**: add its layout to `src/core/protocol/events.ts` and a case in `Engine.apply`.
- **A new alert rule**: add it to `AlertRules` and `DEFAULT_ALERTS` in `src/core/settings.ts`,
  evaluate it in `src/core/engine/alerts.ts`, label it in `src/app/components/alertRules.ts` and
  give it a row in the Alerts settings.
- **A new data source**: implement `Stream` from `src/sources/inputs.ts` (start, stop, tick, now,
  status) and add it to `createStream` in `src/worker/host.ts`.
- **A new column**: add it to the column list in `TokenTable.tsx` with a width and priority; it
  appears when the table is wide enough.

## Known limitations

- Trades that happen while every connection is down are not backfilled. Volumes and counts miss
  them; prices and curves catch up with the next trade.
- Coins launched before the session have no launch time. The table shows how long ago they were
  first seen instead.
- Market cap uses the total supply. Burned or locked coins are not subtracted.
- Values in USD depend on Jupiter's prices for SOL and the quote token.
- Metadata (names, images, links) is creator-supplied and unverified.
- The public RPC endpoint delays and drops log streams (see [data.md](data.md#measurements)).
  The dashboard shows the delay in the status pill once it passes five seconds.
