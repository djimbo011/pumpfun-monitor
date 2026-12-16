import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { Settings } from "../../core/settings.ts";
import type { AlertItem, Snapshot } from "../../core/types.ts";
import type { HostCommand, HostEvent } from "../../worker/protocol.ts";

export interface EngineHandle {
  snapshot: Snapshot | null;
  error: string | null;
  send: (command: HostCommand) => void;
}

/**
 * Starts the engine worker and keeps it in step with the settings and the selected coin. New alerts
 * go to `onAlerts` exactly once, as they arrive.
 */
export function useEngine(settings: Settings, selected: string | null, onAlerts: (items: AlertItem[]) => void): EngineHandle {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const worker = useRef<Worker | null>(null);
  const initial = useRef(settings);
  const announce = useEffectEvent(onAlerts);

  useEffect(() => {
    const instance = new Worker(new URL("../../worker/engine.worker.ts", import.meta.url), { type: "module", name: "engine" });
    instance.onmessage = (event: MessageEvent<HostEvent>) => {
      const message = event.data;
      if (message.type === "error") return setError(message.message);
      setSnapshot(message.snapshot);
      if (message.snapshot.alerts.fresh.length > 0) announce(message.snapshot.alerts.fresh);
    };
    instance.onerror = (event) => setError(event.message || "The engine worker stopped");
    const base = new URL(import.meta.env.BASE_URL, window.location.href).href;
    instance.postMessage({ type: "init", settings: initial.current, base } satisfies HostCommand);
    instance.postMessage({ type: "visibility", hidden: document.hidden } satisfies HostCommand);
    const onVisibility = () => instance.postMessage({ type: "visibility", hidden: document.hidden } satisfies HostCommand);
    document.addEventListener("visibilitychange", onVisibility);
    worker.current = instance;
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      instance.terminate();
      worker.current = null;
    };
  }, []);

  useEffect(() => {
    worker.current?.postMessage({ type: "settings", settings } satisfies HostCommand);
  }, [settings]);

  useEffect(() => {
    worker.current?.postMessage({ type: "select", mint: selected } satisfies HostCommand);
  }, [selected]);

  const send = useCallback((command: HostCommand) => worker.current?.postMessage(command), []);

  return { snapshot, error, send };
}
