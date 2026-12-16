import { Download, Trash2, Upload, X } from "lucide-react";
import type { FormEvent, ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { shortAddress } from "../../core/format.ts";
import { isAddress } from "../../core/protocol/base58.ts";
import type { AlertScope, Settings, SourceConfig } from "../../core/settings.ts";
import { RELAY_SOURCE, REPLAY_SOURCE } from "../../core/settings.ts";
import type { UpdateSettings } from "../hooks/useSettings.ts";
import { unlockSound } from "../lib/sound.ts";
import { RELAY_AVAILABLE } from "../lib/storage.ts";
import { download, exportWatchlist, importWatchlist } from "../lib/watchlist.ts";
import styles from "./SettingsDialog.module.css";
import { Button, IconButton, NumberField, Segmented, Select, Switch } from "./ui.tsx";

export type SettingsSection = "source" | "alerts" | "watchlist" | "display";

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: "source", label: "Data source" },
  { id: "alerts", label: "Alerts" },
  { id: "watchlist", label: "Watchlist" },
  { id: "display", label: "Display and pools" },
];

const SCOPES = [
  { value: "all", label: "All coins" },
  { value: "watchlist", label: "Watchlist only" },
] as const satisfies readonly { value: AlertScope; label: string }[];

function isEndpoint(value: string, schemes: string[]): boolean {
  if (value.startsWith("/")) return true;
  try {
    return schemes.includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function Group({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className={styles.group}>
      <h3 className={styles.groupTitle}>{title}</h3>
      {children}
      {note && <p className={styles.note}>{note}</p>}
    </section>
  );
}

function TextInput({
  label,
  value,
  onChange,
  placeholder,
  invalid,
  width,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  invalid?: boolean;
  width?: number;
}) {
  const id = useId();
  return (
    <span className={styles.textField} style={width ? { width } : undefined}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={invalid || undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </span>
  );
}

type SourceKind = "relay" | "custom" | "replay";

function kindOf(source: SourceConfig): SourceKind {
  if (source.kind === "replay") return "replay";
  return source.wsUrl === RELAY_SOURCE.wsUrl && source.httpUrl === RELAY_SOURCE.httpUrl ? "relay" : "custom";
}

function SourceSection({ settings, update }: { settings: Settings; update: UpdateSettings }) {
  const current = settings.source;
  const [kind, setKind] = useState<SourceKind>(kindOf(current));
  const [wsUrl, setWsUrl] = useState(current.kind === "rpc" && kindOf(current) === "custom" ? current.wsUrl : "");
  const [httpUrl, setHttpUrl] = useState(current.kind === "rpc" && kindOf(current) === "custom" ? current.httpUrl : "");
  const [replayUrl, setReplayUrl] = useState(current.kind === "replay" ? current.url : REPLAY_SOURCE.url);
  const name = useId();

  const draft: SourceConfig =
    kind === "relay"
      ? RELAY_SOURCE
      : kind === "custom"
        ? { kind: "rpc", wsUrl: wsUrl.trim(), httpUrl: httpUrl.trim(), label: "Your RPC" }
        : { kind: "replay", url: replayUrl.trim(), speed: current.kind === "replay" ? current.speed : 1 };
  const wsValid = kind !== "custom" || isEndpoint(wsUrl.trim(), ["ws:", "wss:"]);
  const httpValid = kind !== "custom" || isEndpoint(httpUrl.trim(), ["http:", "https:"]);
  const replayValid = kind !== "replay" || replayUrl.trim() !== "";
  const changed = JSON.stringify(draft) !== JSON.stringify(current);

  const options: { id: SourceKind; title: string; text: string }[] = [
    ...(RELAY_AVAILABLE || kind === "relay"
      ? [
          {
            id: "relay" as const,
            title: "Relay",
            text: "The Node relay that ships with Curvewatch, on this server at /rpc. It keeps only pump events from the Solana stream and holds any RPC key server-side.",
          },
        ]
      : []),
    {
      id: "custom",
      title: "Your RPC endpoint",
      text: "Connects this browser straight to a Solana RPC of your choice. The endpoint has to accept websocket connections from this page.",
    },
    {
      id: "replay",
      title: "Recorded session",
      text: "Plays a recording of real mainnet traffic through the same engine. Useful without a connection, and for testing alert rules.",
    },
  ];

  return (
    <form
      className={styles.stack}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (changed && wsValid && httpValid && replayValid)
          update((d) => {
            d.source = draft;
          });
      }}
    >
      <fieldset className={styles.choices}>
        <legend className="visually-hidden">Where the data comes from</legend>
        {options.map((option) => (
          <label key={option.id} className={styles.choice}>
            <input type="radio" name={name} value={option.id} checked={kind === option.id} onChange={() => setKind(option.id)} />
            <span className={styles.choiceText}>
              <span className={styles.choiceTitle}>{option.title}</span>
              <span className={styles.choiceBody}>{option.text}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {kind === "custom" && (
        <div className={styles.stack}>
          <TextInput label="Websocket URL" value={wsUrl} onChange={setWsUrl} placeholder="wss://…" invalid={wsUrl !== "" && !wsValid} />
          <TextInput label="HTTP URL" value={httpUrl} onChange={setHttpUrl} placeholder="https://…" invalid={httpUrl !== "" && !httpValid} />
          <p className={styles.note}>
            api.mainnet-beta.solana.com refuses websocket connections from web pages, so it only works behind the relay. Without the relay, the pump stream
            costs this browser 0.3 to 0.7 MB/s. The URLs are saved in this browser&rsquo;s storage, where anyone using this browser profile can read a key in
            them. The relay keeps keys off the page.
          </p>
        </div>
      )}
      {kind === "replay" && <TextInput label="Recording URL" value={replayUrl} onChange={setReplayUrl} invalid={!replayValid} />}

      <div className={styles.actions}>
        <Button
          type="submit"
          variant="primary"
          disabled={!changed || !wsValid || !httpValid || !replayValid || (kind === "custom" && (wsUrl === "" || httpUrl === ""))}
        >
          {kind === "replay" ? "Play recording" : "Connect"}
        </Button>
        {!changed && <span className={styles.note}>In use now</span>}
      </div>
    </form>
  );
}

function Rule({
  title,
  text,
  enabled,
  onToggle,
  children,
}: {
  title: string;
  text: string;
  enabled: boolean;
  onToggle: (on: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className={styles.rule} data-off={!enabled || undefined}>
      <div className={styles.ruleHead}>
        <Switch checked={enabled} onChange={onToggle} label={title} hideLabel />
        <div className={styles.ruleText}>
          <span className={styles.ruleTitle}>{title}</span>
          <span className={styles.ruleBody}>{text}</span>
        </div>
      </div>
      {children && <div className={styles.ruleFields}>{children}</div>}
    </div>
  );
}

function AlertsSection({ settings, update, onTest }: { settings: Settings; update: UpdateSettings; onTest: () => void }) {
  const a = settings.alerts;
  const [keywords, setKeywords] = useState(a.launchMatch.keywords.join(", "));
  const [blocked, setBlocked] = useState(false);
  const scope = (rule: "volumeSpike" | "tradeBurst" | "largeTrade" | "devSell" | "nearGraduation" | "migration" | "liquidityDrop") => (
    <Select
      label="Coins"
      value={a[rule].scope}
      options={SCOPES}
      onChange={(v) =>
        update((d) => {
          d.alerts[rule].scope = v;
        })
      }
    />
  );

  const enableBrowser = async (on: boolean) => {
    if (!on)
      return update((d) => {
        d.notifications.browser = false;
      });
    if (!("Notification" in window)) return setBlocked(true);
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    setBlocked(permission !== "granted");
    if (permission === "granted")
      update((d) => {
        d.notifications.browser = true;
      });
  };

  return (
    <div className={styles.stack}>
      <Group title="Rules" note="A rule fires at most once per coin within the quiet period below.">
        <Rule
          title="Volume spike"
          text="Volume in a short window far above the coin's own average before it"
          enabled={a.volumeSpike.enabled}
          onToggle={(on) =>
            update((d) => {
              d.alerts.volumeSpike.enabled = on;
            })
          }
        >
          <NumberField
            label="At least"
            value={a.volumeSpike.minSol}
            min={0}
            step={1}
            suffix="SOL"
            onChange={(v) =>
              update((d) => {
                d.alerts.volumeSpike.minSol = v;
              })
            }
          />
          <NumberField
            label="In"
            value={a.volumeSpike.windowSeconds}
            min={10}
            max={600}
            step={10}
            suffix="s"
            onChange={(v) =>
              update((d) => {
                d.alerts.volumeSpike.windowSeconds = v;
              })
            }
          />
          <NumberField
            label="Times the average"
            value={a.volumeSpike.multiple}
            min={1}
            max={100}
            step={0.5}
            suffix="×"
            onChange={(v) =>
              update((d) => {
                d.alerts.volumeSpike.multiple = v;
              })
            }
          />
          <NumberField
            label="Average over"
            value={a.volumeSpike.baselineMinutes}
            min={1}
            max={55}
            suffix="min"
            onChange={(v) =>
              update((d) => {
                d.alerts.volumeSpike.baselineMinutes = v;
              })
            }
          />
          {scope("volumeSpike")}
        </Rule>
        <Rule
          title="Trade burst"
          text="Many trades in a short window"
          enabled={a.tradeBurst.enabled}
          onToggle={(on) =>
            update((d) => {
              d.alerts.tradeBurst.enabled = on;
            })
          }
        >
          <NumberField
            label="At least"
            value={a.tradeBurst.minTrades}
            min={2}
            suffix="trades"
            onChange={(v) =>
              update((d) => {
                d.alerts.tradeBurst.minTrades = v;
              })
            }
          />
          <NumberField
            label="In"
            value={a.tradeBurst.windowSeconds}
            min={10}
            max={600}
            step={10}
            suffix="s"
            onChange={(v) =>
              update((d) => {
                d.alerts.tradeBurst.windowSeconds = v;
              })
            }
          />
          {scope("tradeBurst")}
        </Rule>
        <Rule
          title="Large trade"
          text="One buy or sell of at least this size"
          enabled={a.largeTrade.enabled}
          onToggle={(on) =>
            update((d) => {
              d.alerts.largeTrade.enabled = on;
            })
          }
        >
          <NumberField
            label="At least"
            value={a.largeTrade.minSol}
            min={0}
            step={1}
            suffix="SOL"
            onChange={(v) =>
              update((d) => {
                d.alerts.largeTrade.minSol = v;
              })
            }
          />
          {scope("largeTrade")}
        </Rule>
        <Rule
          title="Dev selling"
          text="The coin's creator has sold this share of the coins they bought since the stream started"
          enabled={a.devSell.enabled}
          onToggle={(on) =>
            update((d) => {
              d.alerts.devSell.enabled = on;
            })
          }
        >
          <NumberField
            label="Sold at least"
            value={a.devSell.minPercent}
            min={1}
            max={100}
            suffix="%"
            onChange={(v) =>
              update((d) => {
                d.alerts.devSell.minPercent = v;
              })
            }
          />
          {scope("devSell")}
        </Rule>
        <Rule
          title="Near graduation"
          text="The bonding curve passes this point"
          enabled={a.nearGraduation.enabled}
          onToggle={(on) =>
            update((d) => {
              d.alerts.nearGraduation.enabled = on;
            })
          }
        >
          <NumberField
            label="Curve at"
            value={a.nearGraduation.progress}
            min={1}
            max={99}
            suffix="%"
            onChange={(v) =>
              update((d) => {
                d.alerts.nearGraduation.progress = v;
              })
            }
          />
          {scope("nearGraduation")}
        </Rule>
        <Rule
          title="Migration"
          text="A coin graduates and its PumpSwap pool opens"
          enabled={a.migration.enabled}
          onToggle={(on) =>
            update((d) => {
              d.alerts.migration.enabled = on;
            })
          }
        >
          {scope("migration")}
        </Rule>
        <Rule
          title="Liquidity drop"
          text="A streamed PumpSwap pool loses liquidity quickly"
          enabled={a.liquidityDrop.enabled}
          onToggle={(on) =>
            update((d) => {
              d.alerts.liquidityDrop.enabled = on;
            })
          }
        >
          <NumberField
            label="Falls by"
            value={a.liquidityDrop.percent}
            min={1}
            max={100}
            suffix="%"
            onChange={(v) =>
              update((d) => {
                d.alerts.liquidityDrop.percent = v;
              })
            }
          />
          <NumberField
            label="Within"
            value={a.liquidityDrop.windowMinutes}
            min={1}
            max={55}
            suffix="min"
            onChange={(v) =>
              update((d) => {
                d.alerts.liquidityDrop.windowMinutes = v;
              })
            }
          />
          {scope("liquidityDrop")}
        </Rule>
        <Rule
          title="Watched wallet"
          text="A wallet on your watchlist trades any coin"
          enabled={a.walletTrade.enabled}
          onToggle={(on) =>
            update((d) => {
              d.alerts.walletTrade.enabled = on;
            })
          }
        >
          <NumberField
            label="At least"
            value={a.walletTrade.minSol}
            min={0}
            step={0.1}
            suffix="SOL"
            onChange={(v) =>
              update((d) => {
                d.alerts.walletTrade.minSol = v;
              })
            }
          />
        </Rule>
        <Rule
          title="Launch match"
          text="A new coin's name or symbol contains a keyword, or a watched wallet launches a coin"
          enabled={a.launchMatch.enabled}
          onToggle={(on) =>
            update((d) => {
              d.alerts.launchMatch.enabled = on;
            })
          }
        >
          <TextInput
            label="Keywords, comma separated"
            value={keywords}
            width={280}
            onChange={(value) => {
              setKeywords(value);
              update((d) => {
                d.alerts.launchMatch.keywords = value
                  .split(",")
                  .map((k) => k.trim())
                  .filter(Boolean);
              });
            }}
          />
          <span className={styles.inlineSwitch}>
            <Switch
              checked={a.launchMatch.watchedCreators}
              onChange={(on) =>
                update((d) => {
                  d.alerts.launchMatch.watchedCreators = on;
                })
              }
              label="Launches by watched wallets"
            />
          </span>
        </Rule>
        <div className={styles.row}>
          <NumberField
            label="Quiet period per coin and rule"
            value={a.cooldownSeconds}
            min={0}
            max={3600}
            step={10}
            suffix="s"
            width={80}
            onChange={(v) =>
              update((d) => {
                d.alerts.cooldownSeconds = v;
              })
            }
          />
        </div>
      </Group>

      <Group title="Delivery" note="Browser notifications appear only while this tab is in the background; in front, alerts show in the corner of the page.">
        <div className={styles.switches}>
          <Switch checked={settings.notifications.browser} onChange={(on) => void enableBrowser(on)} label="Browser notifications" />
          <Switch
            checked={settings.notifications.sound}
            onChange={(on) => {
              if (on) unlockSound();
              update((d) => {
                d.notifications.sound = on;
              });
            }}
            label="Sound"
          />
          <Button size="sm" variant="ghost" onClick={onTest}>
            Send a test alert
          </Button>
        </div>
        {blocked && (
          <p className={styles.warning}>This browser blocked notifications for the page. Allow them in the site settings, then switch this on again.</p>
        )}
      </Group>
    </div>
  );
}

function AddressList({
  title,
  entries,
  onAdd,
  onRemove,
  addLabel,
  empty,
}: {
  title: string;
  entries: { address: string; label?: string }[];
  onAdd: (address: string, label: string) => void;
  onRemove: (address: string) => void;
  addLabel: string;
  empty: string;
}) {
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const trimmed = address.trim();
  const valid = isAddress(trimmed);
  const duplicate = entries.some((e) => e.address === trimmed);
  return (
    <Group title={`${title} (${entries.length})`}>
      <form
        className={styles.addRow}
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid || duplicate) return;
          onAdd(trimmed, label.trim());
          setAddress("");
          setLabel("");
        }}
      >
        <TextInput label="Address" value={address} onChange={setAddress} placeholder="Base58 address" invalid={trimmed !== "" && !valid} width={300} />
        <TextInput label="Label, optional" value={label} onChange={setLabel} width={160} />
        <Button type="submit" size="md" disabled={!valid || duplicate}>
          {duplicate ? "Already listed" : addLabel}
        </Button>
      </form>
      {entries.length === 0 ? (
        <p className={styles.note}>{empty}</p>
      ) : (
        <ul className={styles.entries}>
          {entries.map((entry) => (
            <li key={entry.address} className={styles.entry}>
              <span className={styles.entryLabel}>{entry.label || shortAddress(entry.address)}</span>
              <span className={`${styles.entryAddress} mono`} title={entry.address}>
                {entry.address}
              </span>
              <IconButton label={`Remove ${entry.label || entry.address}`} icon={Trash2} onClick={() => onRemove(entry.address)} />
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}

function WatchlistSection({ settings, update }: { settings: Settings; update: UpdateSettings }) {
  const file = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { tokens, wallets } = settings.watchlist;

  return (
    <div className={styles.stack}>
      <AddressList
        title="Coins"
        addLabel="Add coin"
        empty="No coins yet. Paste a mint address, or star a coin in any list."
        entries={tokens.map((t) => ({ address: t.mint, label: t.label }))}
        onAdd={(mint, label) =>
          update((d) => {
            d.watchlist.tokens.push({ mint, label: label || undefined, addedAt: Date.now() });
          })
        }
        onRemove={(mint) =>
          update((d) => {
            d.watchlist.tokens = d.watchlist.tokens.filter((t) => t.mint !== mint);
          })
        }
      />
      <AddressList
        title="Wallets"
        addLabel="Add wallet"
        empty="No wallets yet. Trades by watched wallets are labeled on the tape and can raise alerts."
        entries={wallets.map((w) => ({ address: w.address, label: w.label }))}
        onAdd={(address, label) =>
          update((d) => {
            d.watchlist.wallets.push({ address, label: label || undefined, addedAt: Date.now() });
          })
        }
        onRemove={(address) =>
          update((d) => {
            d.watchlist.wallets = d.watchlist.wallets.filter((w) => w.address !== address);
          })
        }
      />
      <Group title="Move between browsers" note={message ?? "Exports are plain JSON. Importing adds entries and keeps the ones you have."}>
        <div className={styles.switches}>
          <Button
            size="sm"
            icon={Download}
            disabled={tokens.length + wallets.length === 0}
            onClick={() => download(exportWatchlist(settings.watchlist), "curvewatch-watchlist.json")}
          >
            Export
          </Button>
          <Button size="sm" icon={Upload} onClick={() => file.current?.click()}>
            Import
          </Button>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (event) => {
              const chosen = event.target.files?.[0];
              event.target.value = "";
              if (!chosen) return;
              try {
                const result = importWatchlist(settings.watchlist, await chosen.text());
                update((d) => {
                  d.watchlist = result.watchlist;
                });
                setMessage(
                  `Added ${result.added} ${result.added === 1 ? "entry" : "entries"}${result.skipped > 0 ? `, skipped ${result.skipped} with invalid addresses` : ""}.`,
                );
              } catch (error) {
                setMessage(
                  error instanceof Error && error.message.includes("Curvewatch") ? error.message : "That file could not be read as a watchlist export.",
                );
              }
            }}
          />
        </div>
      </Group>
    </div>
  );
}

function DisplaySection({ settings, update, onReset }: { settings: Settings; update: UpdateSettings; onReset: () => void }) {
  const [gateway, setGateway] = useState(settings.ipfsGateway);
  const [confirming, setConfirming] = useState(false);
  const gatewayValid = isEndpoint(gateway.trim(), ["https:", "http:"]) && !gateway.trim().startsWith("/");

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 4_000);
    return () => clearTimeout(timer);
  }, [confirming]);

  return (
    <div className={styles.stack}>
      <Group title="Values">
        <Segmented
          label="Show values in"
          value={settings.unit}
          onChange={(unit) =>
            update((d) => {
              d.unit = unit;
            })
          }
          options={[
            { value: "usd", label: "US dollars" },
            { value: "sol", label: "SOL" },
          ]}
        />
      </Group>
      <Group title="Coin images" note="Images and links come from each coin's metadata file, which this browser loads from wherever the creator hosted it.">
        <Switch
          checked={settings.images}
          onChange={(on) =>
            update((d) => {
              d.images = on;
            })
          }
          label="Load coin images and metadata"
        />
        <div className={styles.addRow}>
          <TextInput label="IPFS gateway" value={gateway} onChange={setGateway} invalid={!gatewayValid} width={320} />
          <Button
            disabled={!gatewayValid || gateway.trim() === settings.ipfsGateway}
            onClick={() =>
              update((d) => {
                d.ipfsGateway = gateway.trim();
              })
            }
          >
            Save gateway
          </Button>
        </div>
      </Group>
      <Group
        title="PumpSwap pools"
        note="Each streamed pool is one more log subscription. Watched coins' pools stream first, then the busiest ones the pool search found."
      >
        <div className={styles.row}>
          <NumberField
            label="Pools streamed live"
            value={settings.pools.maxTracked}
            min={0}
            max={100}
            width={72}
            onChange={(v) =>
              update((d) => {
                d.pools.maxTracked = v;
              })
            }
          />
        </div>
        <Switch
          checked={settings.pools.scout}
          onChange={(on) =>
            update((d) => {
              d.pools.scout = on;
            })
          }
          label="Search for busy pools every 30 minutes"
        />
      </Group>
      <Group title="Reset" note="Clears the watchlist, alert rules and every other setting in this browser.">
        <div>
          <Button
            variant={confirming ? "primary" : "secondary"}
            onClick={() => {
              if (!confirming) return setConfirming(true);
              setConfirming(false);
              onReset();
            }}
          >
            {confirming ? "Click again to reset" : "Reset all settings"}
          </Button>
        </div>
      </Group>
    </div>
  );
}

export function SettingsDialog({
  open,
  section,
  settings,
  update,
  onSection,
  onClose,
  onTestAlert,
  onReset,
}: {
  open: boolean;
  section: SettingsSection;
  settings: Settings;
  update: UpdateSettings;
  onSection: (section: SettingsSection) => void;
  onClose: () => void;
  onTestAlert: () => void;
  onReset: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  const title = SECTIONS.find((s) => s.id === section)?.label ?? "Settings";

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="settings-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open && (
        <div className={styles.frame}>
          <nav className={styles.nav} aria-label="Settings sections">
            <span className={styles.navTitle}>Settings</span>
            {SECTIONS.map((s) => (
              <button key={s.id} type="button" className={styles.navItem} aria-current={s.id === section ? "page" : undefined} onClick={() => onSection(s.id)}>
                {s.label}
              </button>
            ))}
          </nav>
          <div className={styles.content}>
            <header className={styles.header}>
              <h2 id="settings-title" className={styles.title}>
                {title}
              </h2>
              <IconButton label="Close settings" icon={X} onClick={onClose} />
            </header>
            <div className={styles.body}>
              {section === "source" && <SourceSection key={JSON.stringify(settings.source)} settings={settings} update={update} />}
              {section === "alerts" && <AlertsSection settings={settings} update={update} onTest={onTestAlert} />}
              {section === "watchlist" && <WatchlistSection settings={settings} update={update} />}
              {section === "display" && <DisplaySection settings={settings} update={update} onReset={onReset} />}
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
