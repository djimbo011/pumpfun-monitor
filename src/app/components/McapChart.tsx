import { useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { BUCKET_MS } from "../../core/engine/activity.ts";
import type { Unit } from "../../core/settings.ts";
import type { PricePoint } from "../../core/types.ts";
import { useElementSize } from "../hooks/useElementSize.ts";
import { axisMoney, clockTime, effectiveUnit, money } from "../lib/money.ts";
import { linear, nearestIndex, niceTicks } from "../lib/scale.ts";
import styles from "./McapChart.module.css";
import { Segmented } from "./ui.tsx";

const LINE_HEIGHT = 148;
const VOLUME_HEIGHT = 64;
const AXIS_HEIGHT = 20;
const LABEL_WIDTH = 56;
const GAP = 2;
/** Each volume bar gets at least this many pixels including the gap, so bars never turn to hairlines. */
const MIN_SLOT = 5;
/** Few bins would otherwise make slabs; bars stay thin and sit at the end of their bin. */
const MAX_BAR = 8;
const TABLE_ROWS = 30;

/** A bar with its far end rounded and the end on the baseline square. `height` grows away from y0. */
function barPath(x: number, y0: number, width: number, height: number, direction: 1 | -1): string {
  const r = Math.min(2, width / 2, height);
  const tip = y0 - direction * height;
  const bend = tip + direction * r;
  return `M${x} ${y0}V${bend}Q${x} ${tip} ${x + r} ${tip}H${x + width - r}Q${x + width} ${tip} ${x + width} ${bend}V${y0}Z`;
}

interface Bin {
  t: number;
  mcap: number;
  buy: number;
  sell: number;
}

/** Groups 10-second buckets into bins wide enough to draw, keeping each bin's last market cap. */
function binSeries(series: PricePoint[], supply: number, slots: number): { bins: Bin[]; binMs: number } {
  const span = series.length > 0 ? series.at(-1)!.t - series[0]!.t + BUCKET_MS : BUCKET_MS;
  const binMs = BUCKET_MS * Math.max(1, Math.ceil(span / BUCKET_MS / Math.max(1, slots)));
  const bins: Bin[] = [];
  for (const point of series) {
    const t = Math.ceil(point.t / binMs) * binMs;
    const last = bins.at(-1);
    const bin = last && last.t === t ? last : (bins.push({ t, mcap: 0, buy: 0, sell: 0 }), bins.at(-1)!);
    bin.mcap = point.price * supply;
    bin.buy += point.buySol;
    bin.sell += point.volumeSol - point.buySol;
  }
  return { bins, binMs };
}

/**
 * Market cap over the session as one line, with buy volume above and sell volume below a shared
 * baseline in a second pane. Both panes share the time axis; hovering shows the values of the
 * nearest bin. A table view lists the same bins.
 */
export function McapChart({ series, supply, now, unit, solUsd }: { series: PricePoint[]; supply: number; now: number; unit: Unit; solUsd: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(box);
  const [view, setView] = useState<"chart" | "table">("chart");
  const [hover, setHover] = useState<number | null>(null);
  const usd = effectiveUnit(unit, solUsd) === "usd";
  const factor = usd ? solUsd! : 1;
  const plotWidth = Math.max(0, width - LABEL_WIDTH);
  const { bins, binMs } = useMemo(() => binSeries(series, supply, Math.floor(plotWidth / MIN_SLOT)), [series, supply, plotWidth]);

  const geometry = useMemo(() => {
    if (bins.length < 2 || plotWidth <= 0) return null;
    const start = bins[0]!.t - binMs;
    const end = Math.max(now, bins.at(-1)!.t);
    const x = linear([start, end], [0, plotWidth]);
    const values = bins.map((b) => b.mcap * factor);
    let low = Math.min(...values);
    let high = Math.max(...values);
    const pad = (high - low) * 0.12 || high * 0.1 || 1;
    low = Math.max(0, low - pad);
    high += pad;
    const y = linear([low, high], [LINE_HEIGHT - 8, 8]);
    const ticks = niceTicks(low, high, 3).filter((t) => t >= low && t <= high);
    const line = bins.map((b, i) => `${i === 0 ? "M" : "L"}${x(b.t).toFixed(1)} ${y(b.mcap * factor).toFixed(1)}`).join("");
    const volumeMax = Math.max(...bins.map((b) => Math.max(b.buy, b.sell)), 1e-9);
    const half = VOLUME_HEIGHT / 2;
    const v = (value: number) => (value / volumeMax) * (half - 2);
    const slot = x(start + binMs) - x(start);
    const barWidth = Math.min(MAX_BAR, Math.max(1, slot - GAP));
    return { x, y, ticks, line, v, half, barWidth, start, end };
  }, [bins, binMs, plotWidth, now, factor]);

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!geometry) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const t = geometry.x.invert(event.clientX - rect.left);
    setHover(nearestIndex(bins, t, (b) => b.t));
  };

  const hovered = hover !== null ? bins[hover] : undefined;
  const latest = bins.at(-1);
  const format = (sol: number) => money(sol, unit, solUsd);

  return (
    <div className={styles.chart}>
      <div className={styles.head}>
        <span className={styles.title}>Market cap{!usd && <span className={styles.unit}> SOL</span>}</span>
        <span className={styles.legend} aria-hidden={view === "table"}>
          <span className={styles.key}>
            <span className={styles.swatchBuy} />
            Buys
          </span>
          <span className={styles.key}>
            <span className={styles.swatchSell} />
            Sells
          </span>
        </span>
        <Segmented
          label="Show as"
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: "chart", label: "Chart" },
            { value: "table", label: "Table" },
          ]}
        />
      </div>

      <div ref={box} className={styles.box}>
        {view === "table" ? (
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Market cap</th>
                <th scope="col">Bought</th>
                <th scope="col">Sold</th>
              </tr>
            </thead>
            <tbody>
              {bins
                .slice(-TABLE_ROWS)
                .reverse()
                .map((bin) => (
                  <tr key={bin.t}>
                    <td className="mono">{clockTime(bin.t)}</td>
                    <td className="num">{format(bin.mcap)}</td>
                    <td className="num">{format(bin.buy)}</td>
                    <td className="num">{format(bin.sell)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : !geometry ? (
          <p className={styles.empty}>The chart starts after trades in two separate {binMs / 1000}-second windows</p>
        ) : (
          <>
            <svg
              className={styles.svg}
              width={width}
              height={LINE_HEIGHT + VOLUME_HEIGHT + AXIS_HEIGHT}
              role="img"
              aria-label={`Market cap from ${format(bins[0]!.mcap)} to ${format(latest!.mcap)} over ${Math.round((geometry.end - geometry.start) / 60_000)} minutes`}
              onPointerMove={onMove}
              onPointerLeave={() => setHover(null)}
            >
              {geometry.ticks.map((tick) => (
                <g key={tick}>
                  <line x1={0} x2={plotWidth} y1={geometry.y(tick)} y2={geometry.y(tick)} className={styles.grid} />
                  <text x={plotWidth + 8} y={geometry.y(tick)} dy="0.32em" className={styles.tick}>
                    {axisMoney(tick / factor, unit, solUsd)}
                  </text>
                </g>
              ))}
              <path d={geometry.line} className={styles.line} />
              {latest && <circle cx={geometry.x(latest.t)} cy={geometry.y(latest.mcap * factor)} r={4} className={styles.dot} />}

              <g transform={`translate(0 ${LINE_HEIGHT})`}>
                <line x1={0} x2={plotWidth} y1={geometry.half} y2={geometry.half} className={styles.baseline} />
                {bins.map((bin) => {
                  const right = geometry.x(bin.t);
                  const left = right - geometry.barWidth;
                  const up = geometry.v(bin.buy);
                  const down = geometry.v(bin.sell);
                  return (
                    <g key={bin.t}>
                      {bin.buy > 0 && <path d={barPath(left, geometry.half - 1, geometry.barWidth, Math.max(1, up), 1)} className={styles.buy} />}
                      {bin.sell > 0 && <path d={barPath(left, geometry.half + 1, geometry.barWidth, Math.max(1, down), -1)} className={styles.sell} />}
                    </g>
                  );
                })}
                <text x={plotWidth + 8} y={geometry.half - 10} className={styles.tick}>
                  Buys
                </text>
                <text x={plotWidth + 8} y={geometry.half + 16} className={styles.tick}>
                  Sells
                </text>
              </g>

              <g transform={`translate(0 ${LINE_HEIGHT + VOLUME_HEIGHT})`}>
                <text x={0} y={14} className={styles.tick}>
                  {clockTime(geometry.start)}
                </text>
                <text x={plotWidth} y={14} textAnchor="end" className={styles.tick}>
                  {clockTime(geometry.end)}
                </text>
              </g>

              {hovered && (
                <g pointerEvents="none">
                  <line x1={geometry.x(hovered.t)} x2={geometry.x(hovered.t)} y1={0} y2={LINE_HEIGHT + VOLUME_HEIGHT} className={styles.cross} />
                  <circle cx={geometry.x(hovered.t)} cy={geometry.y(hovered.mcap * factor)} r={4} className={styles.dot} />
                </g>
              )}
              <rect x={0} y={0} width={plotWidth} height={LINE_HEIGHT + VOLUME_HEIGHT} fill="transparent" />
            </svg>
            {hovered && (
              <div
                className={styles.tooltip}
                style={{
                  left: Math.min(Math.max(0, geometry.x(hovered.t) + 12), Math.max(0, plotWidth - 168)),
                }}
              >
                <span className="mono muted">{clockTime(hovered.t)}</span>
                <span className="num">{format(hovered.mcap)}</span>
                <span className="num">
                  <span className="buy">Bought</span> {format(hovered.buy)}
                </span>
                <span className="num">
                  <span className="sell">Sold</span> {format(hovered.sell)}
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
