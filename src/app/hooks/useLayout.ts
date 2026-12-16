import { useSyncExternalStore } from "react";

export type Layout = "wide" | "medium" | "narrow";

const WIDE = "(min-width: 1280px)";
const MEDIUM = "(min-width: 900px)";

function read(): Layout {
  if (window.matchMedia(WIDE).matches) return "wide";
  return window.matchMedia(MEDIUM).matches ? "medium" : "narrow";
}

function subscribe(onChange: () => void): () => void {
  const queries = [window.matchMedia(WIDE), window.matchMedia(MEDIUM)];
  for (const query of queries) query.addEventListener("change", onChange);
  return () => queries.forEach((query) => query.removeEventListener("change", onChange));
}

/** Three layouts: three columns, two columns, or one panel at a time with a tab bar. */
export function useLayout(): Layout {
  return useSyncExternalStore(subscribe, read, () => "wide");
}
