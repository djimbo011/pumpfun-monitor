import type { Phase } from "../../core/types.ts";

/**
 * The bonding curve in miniature: pump.fun's constant-product price path from launch (left) to
 * graduation (right), drawn from the standard launch reserves. The traversed part is in the accent
 * and the dot marks how far the coin has come. Migrated coins show the full path in grey.
 */
const WIDTH = 36;
const HEIGHT = 16;
const PAD = 3;
const STEPS = 28;
const VIRTUAL_TOKENS = 1_073;
const CURVE_TOKENS = 793.1;

const price = (sold: number) => 1 / (VIRTUAL_TOKENS - CURVE_TOKENS * sold) ** 2;
const START = price(0);
const END = price(1);

function point(sold: number): [number, number] {
  const x = PAD + sold * (WIDTH - 2 * PAD);
  const y = HEIGHT - PAD - ((price(sold) - START) / (END - START)) * (HEIGHT - 2 * PAD);
  return [x, y];
}

function path(to: number): string {
  const steps = Math.max(1, Math.round(STEPS * to));
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const [x, y] = point((i / steps) * to);
    d += `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d;
}

const FULL = path(1);
const partial = new Map<number, string>();

function partialPath(progress: number): string {
  const key = Math.round(progress * 100);
  let d = partial.get(key);
  if (d === undefined) {
    d = path(key / 100);
    partial.set(key, d);
  }
  return d;
}

export function CurveGlyph({ progress, phase }: { progress: number; phase: Phase }) {
  const migrated = phase === "migrated";
  const at = migrated || phase === "complete" ? 1 : Math.min(1, Math.max(0, progress));
  const [cx, cy] = point(at);
  return (
    <svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden style={{ flex: "none", overflow: "visible" }}>
      <path d={FULL} fill="none" stroke="#3a3a3e" strokeWidth={1.5} strokeLinecap="round" />
      {!migrated && at > 0.005 && <path d={partialPath(at)} fill="none" stroke="var(--accent)" strokeWidth={1.5} strokeLinecap="round" />}
      <circle cx={cx} cy={cy} r={2.5} fill={migrated ? "var(--text-2)" : "var(--accent)"} />
    </svg>
  );
}
