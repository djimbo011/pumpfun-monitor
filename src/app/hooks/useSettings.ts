import { useCallback, useEffect, useState } from "react";
import type { Settings } from "../../core/settings.ts";
import { normalizeSettings } from "../../core/settings.ts";
import { loadSettings, saveSettings } from "../lib/storage.ts";

export type UpdateSettings = (mutate: (draft: Settings) => void) => void;

/**
 * Settings persisted in localStorage. Updates take a mutator that edits a copy, and the result is
 * normalized, so no caller can store an out-of-range value.
 */
export function useSettings(): [Settings, UpdateSettings, (next: Settings) => void] {
  const [settings, setSettings] = useState(loadSettings);

  useEffect(() => {
    const timer = setTimeout(() => saveSettings(settings), 300);
    return () => clearTimeout(timer);
  }, [settings]);

  const update = useCallback<UpdateSettings>((mutate) => {
    setSettings((previous) => {
      const draft = structuredClone(previous);
      mutate(draft);
      return normalizeSettings(draft, previous);
    });
  }, []);

  const replace = useCallback((next: Settings) => setSettings(normalizeSettings(next)), []);

  return [settings, update, replace];
}
