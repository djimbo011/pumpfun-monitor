import type { Settings, SourceConfig } from "../../core/settings.ts";
import { RELAY_SOURCE, REPLAY_SOURCE, defaultSettings, normalizeSettings } from "../../core/settings.ts";

const KEY = "curvewatch.settings.v1";

/** Whether a relay serves this page at ./rpc. Builds for static hosting set VITE_RELAY=off. */
export const RELAY_AVAILABLE = import.meta.env.VITE_RELAY !== "off";

/**
 * The source a first visit starts with: the relay when there is one, the recorded session
 * otherwise. VITE_DEFAULT_SOURCE=relay|replay picks one explicitly.
 */
export function initialSource(): SourceConfig {
  switch (import.meta.env.VITE_DEFAULT_SOURCE) {
    case "relay":
      return RELAY_SOURCE;
    case "replay":
      return REPLAY_SOURCE;
    default:
      return RELAY_AVAILABLE ? RELAY_SOURCE : REPLAY_SOURCE;
  }
}

export function loadSettings(): Settings {
  const fallback = defaultSettings(initialSource());
  try {
    const stored = localStorage.getItem(KEY);
    return stored ? normalizeSettings(JSON.parse(stored), fallback) : fallback;
  } catch {
    return fallback;
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Private mode or a full quota: settings last for this visit only.
  }
}

export function clearSettings(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing stored.
  }
}
