# Data: what Curvewatch reads and how

Everything on screen comes from Solana transaction logs, a few account reads and two off-chain
lookups (a SOL price and coin metadata files). This page lists each source, the arithmetic applied
to it, and the measurements behind the defaults. Measurements carry the date they were taken,
because public endpoints change without notice.

## Programs and events

Curvewatch follows two programs:

| Program               | Address                                       |
| --------------------- | --------------------------------------------- |
| pump (bonding curves) | `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P` |
| PumpSwap (AMM pools)  | `pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA` |

Both are Anchor programs. Each one writes its events to the transaction log as `Program data:`
lines holding base64 bytes: an 8-byte discriminator followed by the event's fields in Borsh layout.
The layouts in `src/core/protocol/events.ts` come from the IDLs in
[pump-fun/pump-public-docs](https://github.com/pump-fun/pump-public-docs) at commit `e244b35`
(28 Nov 2026) and checked against live mainnet logs.

| Event                           | Program  | Discriminator      | What Curvewatch takes from it                                                                                   |
| ------------------------------- | -------- | ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `CreateEvent`                   | pump     | `1b72a94ddeeb6376` | A new coin: name, symbol, metadata URI, mint, creator, starting reserves, total supply, quote mint, mayhem flag |
| `TradeEvent`                    | pump     | `bddb7fd34ee661ee` | A buy or sell on the curve: amounts, trader, reserves after the trade                                           |
| `CompleteEvent`                 | pump     | `5f72619cd42e9808` | The curve sold out (graduation)                                                                                 |
| `CompletePumpAmmMigrationEvent` | pump     | `bde95db95c94ea94` | The coin moved to a PumpSwap pool, with the pool address                                                        |
| `CreatePoolEvent`               | PumpSwap | `b1310cd2a076a774` | A pool opened, with its first reserves                                                                          |
| `BuyEvent`                      | PumpSwap | `67f4521f2cf57777` | A pool buy and the reserves it was priced on                                                                    |
| `SellEvent`                     | PumpSwap | `3e2f370aa503dc2a` | A pool sell and the reserves it was priced on                                                                   |
| `DepositEvent`                  | PumpSwap | `78f83d531f8e6b90` | Liquidity added                                                                                                 |
| `WithdrawEvent`                 | PumpSwap | `1609851aa02c47c0` | Liquidity removed                                                                                               |

Programs append fields to their events over time, so each layout has a required prefix and
optional trailing fields that older events lack. The decoder drops an event too short for its
required fields and ignores bytes after the last known field, so an upgrade that appends fields
does not break it.
Curvewatch skips failed transactions: their logs can contain events from instructions the chain
rolled back.

## Numbers on screen

Every pump coin has 6 decimals. Amounts below are in whole units.

**Price on the curve.** The curve is a constant product over virtual reserves, so the spot price is
`virtual quote reserves / virtual token reserves`. Each `TradeEvent` carries the reserves after the
trade, so the price is exact after every trade.

**Market cap.** Price times the total supply from the `CreateEvent`. All 395 coins created in the
two recordings of 15 and 16 Dec 2026 have a supply of 1,000,000,000. The engine keeps values in
SOL and converts them to USD with the current SOL price.

**Bonding curve progress.** `1 - real token reserves / initial real token reserves`, where the
initial real reserves are 793,100,000 coins. This is the percentage pump.fun shows. The curve is
complete when the real token reserves reach zero; `CompleteEvent` confirms it.

**Quote to graduate.** The quote needed to buy every coin left on the curve, from the constant
product on virtual reserves, before fees.

**Quote assets.** Most coins are paired with SOL; events then report the quote mint as
`11111111111111111111111111111111`. Others are paired with a token: of the 138 coins created in the
16 Dec recording, 103 were paired with SOL, 21 with PUMP, 3 with USDC and 11 with other tokens.
Curvewatch converts their values through the quote token's USD price.

**Pools.** PumpSwap prices trades on effective quote reserves: the quote vault balance plus the
pool's signed `virtual_quote_reserves` (pump-public-docs, `NEGATIVE_VIRTUAL_QUOTE_RESERVES.md`).
Pool price is `effective quote / base`. Curvewatch counts liquidity the way DEX screens do, both
sides at the pool price, which is twice the quote side.

**Dev trades.** A trade whose trader is the coin's creator. "Dev sold" is the share of the coins
the creator was seen buying that they have sold since. The session cannot see trades from before
it started, so the share covers only what it saw.

## Lifecycle of a coin

1. `CreateEvent`: the coin appears in Launches and the New list.
2. `TradeEvent`s move the price and the progress. At 90% (configurable) the near-graduation alert fires.
3. `CompleteEvent`: the coin shows as graduated. Trading on the curve has stopped.
4. `CompletePumpAmmMigrationEvent` and `CreatePoolEvent`: the coin shows as moved to PumpSwap. The
   stream subscribes to its pool by address, and pool events take over its price, volume and
   liquidity. The engine ignores curve trades that arrive late for a migrated coin, so they cannot
   overwrite pool state.

## What logs cannot tell, and where it comes from instead

| Missing piece                                            | Source                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Name and symbol of coins launched before the session     | Metaplex metadata account (`getMultipleAccounts`), then the metadata JSON at its URI |
| Image, description, links                                | The metadata JSON, fetched through the configured IPFS gateway                       |
| Reserves of a curve that has not traded yet this session | Bonding curve account (`getMultipleAccounts`)                                        |
| Pools of coins that migrated before the session          | The canonical pool address derived for watched coins, plus the pool scout (below)    |
| SOL and quote token prices in USD                        | Jupiter price API `lite-api.jup.ag/price/v3`, every 30 seconds                       |

The **pool scout** finds busy PumpSwap pools: every 30 minutes it listens to the whole AMM program
for 12 seconds, counts trades per pool, reads the 20 busiest pool accounts and starts tracking the
ones holding pump coins, up to the configured maximum (40 by default). You can turn it off in
Settings, Display and pools.

Each coin's creator writes its metadata, and nobody verifies it. The coin detail says so next to
the description.

## Measurements

These come from a VPS running `scripts/record.ts`, the relay and small probe scripts. The dashboard
reports the delay it sees as "Behind chain" in the connection details, so you can check these
numbers against any endpoint.

### api.mainnet-beta.solana.com (15 and 16 Dec 2026)

- The endpoint refuses a websocket handshake that carries a browser `Origin` header. Web pages
  cannot connect to it directly; the relay can.
- The pump program log stream carries 345 to 472 KB/s on one connection.
- One connection falls behind the chain while it is open. In a 70-second probe the delay grew from
  about 2 seconds to 7, then the server closed the socket (code 1006) after 36 seconds, and the
  delay grew again on the next connection. Across runs the server closed busy streams after 28 to
  70 seconds. Notifications queued at the server when it closes are lost.
- Two connections help. Over the same 240 seconds (16 Dec, from 02:28 UTC), two connections through
  the relay against one direct connection:

  |                                                    | Two connections (relay) | One connection |
  | -------------------------------------------------- | ----------------------- | -------------- |
  | Transactions received                              | 19,624                  | 14,170         |
  | Delay, median                                      | 4.8 s                   | 12.4 s         |
  | Delay, 90th percentile                             | 11.1 s                  | 27.6 s         |
  | Transactions the other run had and this one lacked | 1,574                   | 7,051          |

  This is why the relay opens two upstream connections by default.

- Most pump transactions fail. Over three minutes the relay dropped about 20,000 failed
  transactions a minute and passed on 64 to 96 notifications a second. With failed transactions
  and non-event log lines gone, each notification a browser receives is about 1 KB: the pump stream
  alone came to 24 KB/s at 27 notifications a second, and a full dashboard with its pool
  subscriptions to 112 KB/s at 92 a second ([deploy.md](deploy.md#capacity)).

Dedicated RPC endpoints were not measured. To try one, point the relay at it with `UPSTREAM_WS` and
`UPSTREAM_HTTP`.

### solana-rpc.publicnode.com (16 Dec 2026)

It accepted websocket connections from web pages and answered HTTP with
`access-control-allow-origin: *`.
In tests between 02:05 and 02:13 UTC the pump stream ran about one second behind the chain. From
02:13 the pump subscription went silent: the server confirmed new subscriptions but sent no
notifications, from two different IP addresses, while slot subscriptions and an unfiltered log
subscription on the same endpoint kept working. Curvewatch does not offer it as a preset for that
reason.

### Off-chain services (15 and 16 Dec 2026)

- Jupiter `lite-api.jup.ag/price/v3` answers browsers (CORS allowed) and needs no key.
- Pyth Hermes answered 401 and is not used.
- `ipfs.io` and `dweb.link` answered 429 to scripted requests from two different IP addresses;
  `gateway.pinata.cloud` answered 200. The gateway is a setting (Display and pools); the recorder
  takes `--gateway`.
- Some metadata hosts serve images with `Cross-Origin-Resource-Policy: same-origin`, which browsers
  refuse to show on another site. Those coins fall back to a monogram.
