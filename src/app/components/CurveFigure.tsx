import { useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { formatCoins, formatPercent } from "../../core/format.ts";
import type { Unit } from "../../core/settings.ts";
import type { TokenDetail } from "../../core/types.ts";
import { useElementSize } from "../hooks/useElementSize.ts";
import { moneyLabel } from "../lib/money.ts";
import { linear } from "../lib/scale.ts";
import styles from "./CurveFigure.module.css";

const HEIGHT = 128;
const TOP = 20;
const BOTTOM = 22;
const STEPS = 96;
/** Coins a standard curve sells before it completes (793.1M of the 1B supply). */
const STANDARD_CURVE_COINS = 793_100_000;

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/**
 * The coin's own bonding curve: market cap against coins sold, from launch to graduation. The path
 * comes from the current reserves (constant product k = virtual coins × virtual quote), so it also
 * fits curves whose virtual reserves differ from the standard launch values.
 */
export function CurveFigure({ detail, unit, solUsd }: { detail: TokenDetail; unit: Unit; solUsd: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(box);
  const [hover, setHover] = useState<number | null>(null);
  const curve = detail.curve!;
  const progress = detail.row.phase === "curve" ? detail.row.progress : 1;

  const model = useMemo(() => {
    const total = progress < 0.999 && curve.realToken > 0 ? curve.realToken / (1 - progress) : STANDARD_CURVE_COINS;
    const sold = Math.max(0, total - curve.realToken);
    const k = curve.virtualToken * curve.virtualQuote;
    const startVirtual = curve.virtualToken + sold;
    const mcapAt = (coinsSold: number) => (k / (startVirtual - coinsSold) ** 2) * detail.supply;
    return { total, sold, mcapAt, start: mcapAt(0), end: mcapAt(total) };
  }, [curve, progress, detail.supply]);

  const geometry = useMemo(() => {
    if (width <= 0) return null;
    const x = linear([0, model.total], [4, width - 4]);
    const y = linear([model.start, model.end], [HEIGHT - BOTTOM, TOP]);
    const point = (coins: number) => `${x(coins).toFixed(1)} ${y(model.mcapAt(coins)).toFixed(1)}`;
    const path = (to: number) => Array.from({ length: STEPS + 1 }, (_, i) => `${i === 0 ? "M" : "L"}${point((i / STEPS) * to)}`).join("");
    const traversed = path(model.sold);
    const area = `${traversed}L${x(model.sold).toFixed(1)} ${HEIGHT - BOTTOM}L${x(0).toFixed(1)} ${HEIGHT - BOTTOM}Z`;
    return { x, y, full: path(model.total), traversed, area };
  }, [width, model]);

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!geometry) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setHover(Math.min(model.total, Math.max(0, geometry.x.invert(event.clientX - rect.left))));
  };

  const quoteSymbol = detail.row.quoteSymbol;
  // SOL-paired curves follow the page's unit; other quotes are labeled in their own asset.
  const label = (value: number) => (quoteSymbol === "SOL" ? moneyLabel(value, unit, solUsd) : `${compact.format(value)} ${quoteSymbol}`);
  const cx = geometry?.x(model.sold) ?? 0;
  const cy = geometry?.y(model.mcapAt(model.sold)) ?? 0;

  return (
    <div ref={box} className={styles.figure}>
      {geometry && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Bonding curve ${formatPercent(progress)} sold. Market cap ${label(model.start)} at launch, ${label(model.end)} at graduation.`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          className={styles.svg}
        >
          <line x1={geometry.x(0)} x2={geometry.x(model.total)} y1={HEIGHT - BOTTOM} y2={HEIGHT - BOTTOM} className={styles.axis} />
          <path d={geometry.area} className={styles.area} />
          <path d={geometry.full} className={styles.rest} />
          <path d={geometry.traversed} className={styles.done} />
          <line x1={cx} x2={cx} y1={cy} y2={HEIGHT - BOTTOM} className={styles.guide} />
          <circle cx={cx} cy={cy} r={5} className={styles.dot} />

          <text x={geometry.x(0)} y={HEIGHT - BOTTOM - 8} className={styles.value}>
            {label(model.start)}
          </text>
          <text x={geometry.x(model.total)} y={TOP - 8} textAnchor="end" className={styles.value}>
            {label(model.end)} at graduation
          </text>
          <text x={geometry.x(0)} y={HEIGHT - 6} className={styles.tick}>
            Launch
          </text>
          <text x={geometry.x(model.total)} y={HEIGHT - 6} textAnchor="end" className={styles.tick}>
            {formatCoins(model.total)} coins sold
          </text>

          {hover !== null && (
            <g pointerEvents="none">
              <line x1={geometry.x(hover)} x2={geometry.x(hover)} y1={TOP} y2={HEIGHT - BOTTOM} className={styles.cross} />
              <circle cx={geometry.x(hover)} cy={geometry.y(model.mcapAt(hover))} r={4} className={styles.hoverDot} />
            </g>
          )}
        </svg>
      )}
      {hover !== null && geometry && (
        <div className={styles.readout} style={{ left: Math.min(Math.max(0, geometry.x(hover) + 10), Math.max(0, width - 176)) }}>
          <span className="num">{formatPercent(hover / model.total)} sold</span>
          <span className="num">Market cap {label(model.mcapAt(hover))}</span>
        </div>
      )}
    </div>
  );
}
