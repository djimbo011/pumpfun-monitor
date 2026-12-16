import { formatSolAmount, formatUsd } from "../../core/format.ts";
import type { Unit } from "../../core/settings.ts";

/**
 * Formats a SOL value in the unit the user picked. Without a SOL price the value stays in SOL, so
 * callers that print a unit label should ask `effectiveUnit` which one was used.
 */
export function money(sol: number | null, unit: Unit, solUsd: number | null): string {
  if (sol === null || !Number.isFinite(sol)) return "—";
  return effectiveUnit(unit, solUsd) === "usd" ? formatUsd(sol * solUsd!) : formatSolAmount(sol);
}

export function effectiveUnit(unit: Unit, solUsd: number | null): Unit {
  return unit === "usd" && solUsd !== null ? "usd" : "sol";
}

const axis = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });

/** Short money for chart axes, where neighbouring ticks must read alike: "$5K", "$7.5K", "$10K". */
export function axisMoney(sol: number, unit: Unit, solUsd: number | null): string {
  return effectiveUnit(unit, solUsd) === "usd" ? `$${axis.format(sol * solUsd!)}` : axis.format(sol);
}

/** Money with the unit spelled out for SOL, for places without a column header. */
export function moneyLabel(sol: number | null, unit: Unit, solUsd: number | null): string {
  const text = money(sol, unit, solUsd);
  return text !== "—" && effectiveUnit(unit, solUsd) === "sol" ? `${text} SOL` : text;
}

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const dateTime = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

export const clockTime = (at: number) => clock.format(at);
export const shortDateTime = (at: number) => dateTime.format(at);

/** Playback position as m:ss. */
export function playbackTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";

/**
 * Prices per coin are tiny. Below 0.0001 the run of zeros after the decimal point is written as a
 * subscript count, the way DEX screens do: 0.0000000289 becomes 0.0₇289.
 */
export function formatTinyPrice(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  let zeros = Math.floor(-Math.log10(value));
  let scaled = Math.round(value * 10 ** (zeros + 3));
  if (scaled >= 1_000) {
    zeros -= 1;
    scaled = Math.round(scaled / 10);
  }
  if (zeros < 4) return String(Number(value.toPrecision(3)));
  const digits = String(scaled).replace(/0+$/, "");
  const count = [...String(zeros)].map((d) => SUBSCRIPT[Number(d)]).join("");
  return `0.0${count}${digits}`;
}
