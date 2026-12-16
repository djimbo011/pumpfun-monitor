import type { ReactNode, RefObject } from "react";
import { useEffect, useRef } from "react";
import styles from "./Popover.module.css";

/**
 * A panel anchored under a trigger. Closes on Escape (returning focus to the trigger) and on a
 * pointer press outside both the panel and the trigger.
 */
export function Popover({
  open,
  onClose,
  anchor,
  align = "end",
  width = 360,
  label,
  children,
}: {
  open: boolean;
  onClose: () => void;
  anchor: RefObject<HTMLElement | null>;
  align?: "start" | "end";
  width?: number;
  label: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || anchor.current?.contains(target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
      anchor.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose, anchor]);

  if (!open) return null;
  return (
    <div ref={panel} role="dialog" aria-label={label} className={`${styles.popover} ${styles[align]}`} style={{ width }}>
      {children}
    </div>
  );
}
