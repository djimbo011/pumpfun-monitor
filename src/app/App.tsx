import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { shortAddress } from "../core/format.ts";
import { isAddress } from "../core/protocol/base58.ts";
import { RELAY_SOURCE, REPLAY_SOURCE, TAB_SORT, defaultSettings } from "../core/settings.ts";
import type { AlertItem } from "../core/types.ts";
import styles from "./App.module.css";
import { AlertsPanel } from "./components/AlertsPanel.tsx";
import { Detail } from "./components/Detail.tsx";
import { Events } from "./components/Events.tsx";
import { LaunchFeed } from "./components/LaunchFeed.tsx";
import { Popover } from "./components/Popover.tsx";
import { ReplayBar } from "./components/ReplayBar.tsx";
import type { SettingsSection } from "./components/SettingsDialog.tsx";
import { SettingsDialog } from "./components/SettingsDialog.tsx";
import { Tape } from "./components/Tape.tsx";
import { Toasts } from "./components/Toasts.tsx";
import { TokenTable } from "./components/TokenTable.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { Button, IconButton, Segmented } from "./components/ui.tsx";
import { useEngine } from "./hooks/useEngine.ts";
import { useLayout } from "./hooks/useLayout.ts";
import { useSettings } from "./hooks/useSettings.ts";
import { chime } from "./lib/sound.ts";
import { clearSettings, initialSource } from "./lib/storage.ts";

const TOAST_MS = 8_000;
const MAX_TOASTS = 3;
const MAX_NOTIFICATIONS = 3;
/** How long a live source may stay silent before the page suggests the recording instead. */
const SILENT_SOURCE_MS = 8_000;

const SILENT_HINT: Record<string, string> = {
  [RELAY_SOURCE.label]: "Start it with npm run relay, or watch the recorded session.",
};

type Pane = "coins" | "launches" | "tape" | "events";
type RailPane = "tape" | "launches" | "events";

function coinFromUrl(): string | null {
  const coin = new URLSearchParams(window.location.search).get("coin");
  return coin && isAddress(coin) ? coin : null;
}

export function App() {
  const [settings, update, replace] = useSettings();
  const layout = useLayout();
  const [selected, setSelected] = useState<string | null>(coinFromUrl);
  const [toasts, setToasts] = useState<{ alert: AlertItem; until: number }[]>([]);
  const [unread, setUnread] = useState(0);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [section, setSection] = useState<SettingsSection>("source");
  const [pane, setPane] = useState<Pane>("coins");
  const [railPane, setRailPane] = useState<RailPane>("tape");
  const searchRef = useRef<HTMLInputElement>(null);
  const alertsAnchor = useRef<HTMLButtonElement>(null);
  const lastChime = useRef(0);
  const alertsOpenRef = useRef(alertsOpen);
  useEffect(() => {
    alertsOpenRef.current = alertsOpen;
  }, [alertsOpen]);

  const deliver = useCallback(
    (items: AlertItem[], force = false) => {
      const until = Date.now() + TOAST_MS;
      setToasts((current) =>
        [
          ...items
            .slice(-MAX_TOASTS)
            .reverse()
            .map((alert) => ({ alert, until })),
          ...current,
        ].slice(0, MAX_TOASTS),
      );
      if (!alertsOpenRef.current) setUnread((count) => count + items.length);
      if (settings.notifications.sound && Date.now() - lastChime.current > 2_000) {
        lastChime.current = Date.now();
        chime();
      }
      const canNotify = settings.notifications.browser && "Notification" in window && Notification.permission === "granted";
      if (canNotify && (document.hidden || force)) {
        for (const alert of items.slice(-MAX_NOTIFICATIONS)) {
          new Notification(`${alert.title}${alert.symbol ? ` · ${alert.symbol}` : ""}`, { body: alert.detail, tag: alert.id });
        }
        if (items.length > MAX_NOTIFICATIONS)
          new Notification(`${items.length - MAX_NOTIFICATIONS} more alerts`, { body: "Open Curvewatch to see them all", tag: "more" });
      }
    },
    [settings.notifications],
  );

  const { snapshot, error, send } = useEngine(settings, selected, deliver);

  useEffect(() => {
    if (toasts.length === 0) return;
    const next = Math.min(...toasts.map((t) => t.until)) - Date.now();
    const timer = setTimeout(() => setToasts((current) => current.filter((t) => t.until > Date.now())), Math.max(0, next));
    return () => clearTimeout(timer);
  }, [toasts]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (selected) url.searchParams.set("coin", selected);
    else url.searchParams.delete("coin");
    window.history.replaceState(null, "", url);
  }, [selected]);

  useEffect(() => {
    document.title = unread > 0 ? `(${unread}) Curvewatch` : "Curvewatch · pump.fun monitor";
  }, [unread]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]");
      if (event.key === "/" && !typing && !settingsOpen) {
        event.preventDefault();
        setPane("coins");
        searchRef.current?.focus();
      } else if (event.key === "Escape" && !settingsOpen && selected) {
        setSelected(null);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [settingsOpen, selected]);

  const openSettings = (next: SettingsSection) => {
    setSection(next);
    setSettingsOpen(true);
    setAlertsOpen(false);
  };

  const toggleWatch = (mint: string) =>
    update((draft) => {
      const tokens = draft.watchlist.tokens;
      draft.watchlist.tokens = tokens.some((t) => t.mint === mint) ? tokens.filter((t) => t.mint !== mint) : [...tokens, { mint, addedAt: Date.now() }];
    });

  const toggleWallet = (address: string, label: string) =>
    update((draft) => {
      const wallets = draft.watchlist.wallets;
      draft.watchlist.wallets = wallets.some((w) => w.address === address)
        ? wallets.filter((w) => w.address !== address)
        : [...wallets, { address, label, addedAt: Date.now() }];
    });

  const select = (mint: string) => {
    setSelected(mint);
    setAlertsOpen(false);
  };

  const status = snapshot?.status;
  const now = snapshot?.at ?? 0;
  const live = status?.state === "live" || status?.state === "replaying";
  const unit = settings.unit;
  const solUsd = snapshot?.solUsd ?? null;
  // Live engine time is wall time, so these comparisons use the snapshot's clock.
  const silent =
    status?.kind === "rpc" &&
    status.state !== "live" &&
    now - status.since > SILENT_SOURCE_MS &&
    (status.lastEventAt === null || now - status.lastEventAt > SILENT_SOURCE_MS);
  const watchedWallets = new Set(settings.watchlist.wallets.map((w) => w.address));

  const launchFeed = snapshot && (
    <LaunchFeed
      launches={snapshot.launches}
      now={now}
      perMinute={snapshot.rates.launchesPerMinute}
      unit={unit}
      solUsd={solUsd}
      images={settings.images}
      selected={selected}
      onSelect={select}
      onWatch={toggleWatch}
      live={live}
    />
  );
  const table = snapshot && (
    <TokenTable
      view={settings.view}
      rows={snapshot.table.rows}
      total={snapshot.table.total}
      tracked={snapshot.table.tracked}
      watchCount={settings.watchlist.tokens.length}
      now={now}
      unit={unit}
      solUsd={solUsd}
      images={settings.images}
      layout={layout}
      selected={selected}
      live={live}
      searchRef={searchRef}
      onTab={(tab) =>
        update((draft) => {
          draft.view.tab = tab;
          draft.view.sort = TAB_SORT[tab];
        })
      }
      onSort={(sort) =>
        update((draft) => {
          draft.view.sort = sort;
        })
      }
      onFilter={(patch) =>
        update((draft) => {
          Object.assign(draft.view.filter, patch);
        })
      }
      onSelect={select}
      onWatch={toggleWatch}
    />
  );
  const tape = snapshot && (
    <Tape
      trades={snapshot.tape}
      settings={settings.tape}
      unit={unit}
      solUsd={solUsd}
      live={live}
      onChange={(patch) =>
        update((draft) => {
          Object.assign(draft.tape, patch);
        })
      }
      onSelect={select}
    />
  );
  const events = snapshot && <Events items={snapshot.happenings} now={now} unit={unit} solUsd={solUsd} onSelect={select} />;

  const detail =
    selected && snapshot ? (
      snapshot.detail ? (
        <Detail
          detail={snapshot.detail}
          now={now}
          unit={unit}
          solUsd={solUsd}
          images={settings.images}
          creatorWatched={snapshot.detail.creator !== null && watchedWallets.has(snapshot.detail.creator)}
          poolsMax={snapshot.pools.max}
          sheet={layout === "narrow"}
          onClose={() => setSelected(null)}
          onWatch={toggleWatch}
          onWatchWallet={toggleWallet}
        />
      ) : (
        <aside className={layout === "narrow" ? `${styles.missing} ${styles.sheet}` : styles.missing} aria-label="Coin details">
          <header className={styles.missingHead}>
            <span className="mono">{shortAddress(selected)}</span>
            <IconButton label="Close details" icon={X} onClick={() => setSelected(null)} />
          </header>
          <p>No data for this coin in the current session.</p>
          <p className={styles.missingNote}>It shows up after its next trade. Starred coins load their curve or pool right away when the source is live.</p>
          <div>
            <Button size="sm" onClick={() => toggleWatch(selected)}>
              {settings.watchlist.tokens.some((t) => t.mint === selected) ? "On your watchlist" : "Watch this coin"}
            </Button>
          </div>
        </aside>
      )
    ) : null;

  const rail =
    layout === "wide" ? (
      <div className={styles.rail}>
        {tape}
        {events}
      </div>
    ) : (
      <div className={styles.railTabs}>
        <div className={styles.railSwitch}>
          <Segmented
            label="Side panel"
            size="sm"
            value={railPane}
            onChange={setRailPane}
            options={[
              { value: "tape", label: "Tape" },
              { value: "launches", label: "Launches" },
              { value: "events", label: "Events" },
            ]}
          />
        </div>
        {railPane === "tape" ? tape : railPane === "launches" ? launchFeed : events}
      </div>
    );

  return (
    <div className={styles.shell} data-layout={layout}>
      <div className={styles.top}>
        <TopBar
          snapshot={snapshot}
          unit={unit}
          onUnit={(next) =>
            update((draft) => {
              draft.unit = next;
            })
          }
          unread={unread}
          alertsOpen={alertsOpen}
          onAlerts={() => {
            setAlertsOpen((open) => !open);
            setUnread(0);
          }}
          onSettings={() => openSettings(section)}
          compact={layout === "narrow"}
          alertsAnchor={alertsAnchor}
        />
        <div className={styles.alertsAnchor}>
          <Popover open={alertsOpen} onClose={() => setAlertsOpen(false)} anchor={alertsAnchor} align="end" width={400} label="Alerts">
            <AlertsPanel
              items={snapshot?.alerts.items ?? []}
              now={now}
              onSelect={select}
              onClear={() => {
                send({ type: "clearAlerts" });
                setUnread(0);
              }}
              onRules={() => openSettings("alerts")}
            />
          </Popover>
        </div>
      </div>

      {status?.kind === "replay" && (
        <ReplayBar
          status={status}
          compact={layout === "narrow"}
          onPause={() => send({ type: "replay", action: "pause" })}
          onResume={() => send({ type: "replay", action: "resume" })}
          onRestart={() => send({ type: "restart" })}
          onSeek={(position) => send({ type: "seek", position })}
          onSpeed={(speed) =>
            update((draft) => {
              if (draft.source.kind === "replay") draft.source.speed = speed;
            })
          }
          onGoLive={() => openSettings("source")}
        />
      )}

      {(silent || error) && (
        <div className={styles.banner} role="alert">
          <span>
            {error
              ? `The engine stopped: ${error}`
              : `No data from ${status?.label ?? "the source"} at ${status?.endpoint ?? ""}. ${SILENT_HINT[status?.label ?? ""] ?? "Check the endpoint, or watch the recorded session."}`}
          </span>
          {!error && (
            <Button
              size="sm"
              onClick={() =>
                update((draft) => {
                  draft.source = REPLAY_SOURCE;
                })
              }
            >
              Watch the recording
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => (error ? window.location.reload() : send({ type: "restart" }))}>
            {error ? "Reload" : "Try again"}
          </Button>
        </div>
      )}

      {!snapshot ? (
        <div className={styles.loading}>Starting the engine</div>
      ) : layout === "narrow" ? (
        <>
          <main className={styles.single}>{pane === "coins" ? table : pane === "launches" ? launchFeed : pane === "tape" ? tape : events}</main>
          <nav className={styles.tabbar} aria-label="Panels">
            {(["coins", "launches", "tape", "events"] as const).map((id) => (
              <button key={id} type="button" className={styles.tabbarItem} aria-current={pane === id ? "page" : undefined} onClick={() => setPane(id)}>
                {id === "coins" ? "Coins" : id === "launches" ? "Launches" : id === "tape" ? "Tape" : "Events"}
              </button>
            ))}
          </nav>
          {detail}
        </>
      ) : (
        <main className={styles.grid} data-detail={detail ? "open" : undefined}>
          {layout === "wide" && launchFeed}
          {table}
          {detail ?? rail}
        </main>
      )}

      <Toasts
        items={alertsOpen ? [] : toasts.map((t) => t.alert)}
        onOpen={(alert) => {
          if (alert.mint) select(alert.mint);
          setToasts((current) => current.filter((t) => t.alert.id !== alert.id));
        }}
        onDismiss={(id) => setToasts((current) => current.filter((t) => t.alert.id !== id))}
      />

      <SettingsDialog
        open={settingsOpen}
        section={section}
        settings={settings}
        update={update}
        onSection={setSection}
        onClose={() => setSettingsOpen(false)}
        onTestAlert={() =>
          deliver(
            [
              {
                id: `test-${Date.now()}`,
                at: Date.now(),
                rule: "largeTrade",
                mint: null,
                symbol: null,
                title: "Test alert",
                detail: "Delivery works: corner card, sound and browser notification",
                signature: null,
              },
            ],
            true,
          )
        }
        onReset={() => {
          clearSettings();
          replace(defaultSettings(initialSource()));
          setUnread(0);
        }}
      />
    </div>
  );
}
