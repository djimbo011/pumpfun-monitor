# Deploying

The relay (`server/main.ts`) holds the upstream Solana connections that every open dashboard shares.
Started with `--serve dist`, it also serves the built dashboard on the same port, so one process
is the whole deployment. A static build with no relay can only play the recorded session; the
GitHub Pages demo is one.

## Node

Node 22.18 or newer runs the TypeScript sources directly, with no compile step for the server.

```sh
npm ci
npm run build
cp .env.example .env    # then set UPSTREAM_WS, UPSTREAM_HTTP and ALLOWED_ORIGINS
npm start               # relay and dashboard on http://127.0.0.1:8787
```

`npm start` reads `.env` if it exists. [configuration.md](configuration.md) describes every
variable.

## Docker

```sh
cp .env.example .env
docker compose up -d --build
curl -s http://127.0.0.1:8787/healthz
```

Compose takes `HOST` and `PORT` from `.env` as the address the container is published on, which is
`127.0.0.1:8787` by default. Set `HOST=0.0.0.0` only when no reverse proxy sits in front. Inside the
container the relay listens on `0.0.0.0:8787`.

Without Compose:

```sh
docker build -t curvewatch .
docker run -d --name curvewatch -p 127.0.0.1:8787:8787 --env-file .env -e HOST=0.0.0.0 --restart unless-stopped curvewatch
```

`-e HOST=0.0.0.0` overrides the `HOST=127.0.0.1` line in `.env`. Without it the relay would listen
only inside the container, out of reach of the published port.

The image is built from `node:22-alpine` (261 MB), runs as the unprivileged `node` user and has a
health check on `/healthz`.

## Behind nginx

Put TLS in front with any reverse proxy that passes websocket upgrades. For nginx:

```nginx
map $http_upgrade $connection_upgrade {
  default upgrade;
  ''      close;
}

server {
  listen 443 ssl;
  server_name monitor.example.com;
  # ssl_certificate and ssl_certificate_key as usual

  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
}
```

And in `.env`:

```sh
TRUST_PROXY=true
ALLOWED_ORIGINS=https://monitor.example.com
```

With `TRUST_PROXY=true` the relay rate-limits by the last address in `X-Forwarded-For`, the one
nginx appends. A client can write its own addresses into the header, but those come earlier in the
list and the relay ignores them. If a CDN sits in front of nginx, restore the visitor's address in
nginx first (its realip module), or the limit applies to each CDN node instead of each visitor.

Checked on 16 December 2026 with the `nginx:alpine` image: through the proxy, a `logsSubscribe` on
the pump program received 449 notifications in 10 seconds, and eight requests with made-up
`X-Forwarded-For` values hit the limit after the burst of three (`HTTP_RATE_PER_SECOND=1`).

## systemd

For a host without Docker, assuming the repository is built in `/opt/curvewatch` and a
`curvewatch` user exists:

```ini
[Unit]
Description=Curvewatch relay and dashboard
After=network-online.target
Wants=network-online.target

[Service]
User=curvewatch
WorkingDirectory=/opt/curvewatch
EnvironmentFile=/opt/curvewatch/.env
ExecStart=/usr/bin/node server/main.ts --serve dist
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Use the path `command -v node` prints in `ExecStart`. The relay writes no files, so the strict
sandbox options do not get in its way. Logs go to the journal: two lines at start, then one summary
a minute:

```text
clients 1  topics 1  upstreams open (reconnects 0, gaps 0), open (reconnects 1, gaps 1)  forwarded 62.0/s  duplicates 19363  failed tx dropped 19248  slow-client drops 0
```

## GitHub Pages

The demo is a static build that opens the recorded session, served from the `gh-pages` branch:

```sh
BASE_PATH=/pumpfun-monitor/ VITE_RELAY=off npm run build
touch dist/.nojekyll
```

Push the contents of `dist` to the `gh-pages` branch and pick that branch under Settings, Pages.
`BASE_PATH` is the repository name between slashes; `.nojekyll` stops Pages from running Jekyll on
the files.

Without a relay the Settings dialog offers the recorded session and "Your RPC endpoint". The second
works only with a provider that accepts websocket connections from web pages, and each visitor has
to bring their own endpoint. Live data for every visitor needs the relay.

## Health and logs

`GET /healthz` answers `200` for as long as the process runs, with the state of each upstream
connection, the number of clients and topics, and counters. This one is from a relay with one
client, a minute after start:

```json
{
  "ok": true,
  "upstreams": [
    { "host": "api.mainnet-beta.solana.com", "state": "open", "reconnects": 0, "gaps": 0, "lastMessageAt": 1797390726784 },
    { "host": "api.mainnet-beta.solana.com", "state": "open", "reconnects": 1, "gaps": 1, "lastMessageAt": 1797390726840 }
  ],
  "clients": 1,
  "topics": 1,
  "stats": { "forwarded": 3951, "duplicates": 19974, "droppedFailed": 19538, "droppedSlowClient": 0 },
  "uptimeSeconds": 64
}
```

By then the second connection had dropped and reconnected once (`gaps: 1`) while the first kept
delivering.

`ok` is false while no upstream connection is open. Upstream connections reconnect by themselves,
so a restart does not help with that; the container health check therefore only checks that the
process answers.

## Capacity

Measured on 16 December 2026 with the Docker image, two upstream connections to
`api.mainnet-beta.solana.com` and one dashboard open, over 125 seconds:

| What                                                   | Measured                         |
| ------------------------------------------------------ | -------------------------------- |
| Data from the upstream                                 | 537 KB/s, about 45 GB a day      |
| Data to each open dashboard                            | 112 KB/s                         |
| Notifications sent to the dashboard                    | 92 per second                    |
| Copies dropped because both connections delivered them | 264 per second                   |
| Failed transactions dropped                            | 388 per second                   |
| Relay memory and CPU, one client on the pump program   | 35 MB, about a third of one core |

With no dashboard connected the relay holds no subscriptions and the upstream traffic falls to zero.
All of these numbers follow pump.fun activity, so expect them to change through the day. Outbound
traffic grows with every open dashboard; `MAX_CLIENTS` caps how many the relay serves.

## Security

- RPC keys stay in `UPSTREAM_WS` and `UPSTREAM_HTTP`. Browsers talk only to `/rpc` on the relay.
- `/rpc` over HTTP forwards four read-only methods: `getMultipleAccounts`, `getAccountInfo`,
  `getHealth` and `getSlot`. The relay refuses any other method before it reaches the upstream.
- Over the websocket, clients may call `logsSubscribe` for one address at a time and
  `logsUnsubscribe`, up to `MAX_SUBSCRIPTIONS_PER_CLIENT` subscriptions. The relay refuses `"all"`
  and every other method.
- Set `ALLOWED_ORIGINS` to the site's own origin so other pages cannot use your relay and your
  upstream quota.
- Turn on `TRUST_PROXY` only when a proxy you control sets `X-Forwarded-For`. On a relay that
  clients reach directly they could otherwise choose their own address.
