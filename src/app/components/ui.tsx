import { Check, Copy } from "lucide-react";
import type { ButtonHTMLAttributes, ComponentType, ReactNode, Ref } from "react";
import { useEffect, useId, useState } from "react";
import { shortAddress } from "../../core/format.ts";
import { EXTERNAL } from "../lib/links.ts";
import styles from "./ui.module.css";

type IconComponent = ComponentType<{ size?: number; strokeWidth?: number; "aria-hidden"?: boolean }>;

export const ICON = { size: 16, strokeWidth: 1.5 } as const;

export function Icon({ icon: Glyph, size = ICON.size }: { icon: IconComponent; size?: number }) {
  return <Glyph size={size} strokeWidth={ICON.strokeWidth} aria-hidden />;
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
  icon?: IconComponent;
}

export function Button({ variant = "secondary", size = "md", icon, children, className, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} className={[styles.button, styles[variant], styles[size], className].filter(Boolean).join(" ")} {...rest}>
      {icon && <Icon icon={icon} />}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  icon: IconComponent;
  badge?: number;
}

export function IconButton({ label, icon, badge, className, type = "button", ...rest }: IconButtonProps) {
  return (
    <button type={type} aria-label={label} title={label} className={[styles.iconButton, className].filter(Boolean).join(" ")} {...rest}>
      <Icon icon={icon} />
      {badge !== undefined && badge > 0 && <span className={`${styles.badge} num`}>{badge > 99 ? "99+" : badge}</span>}
    </button>
  );
}

export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  size = "md",
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`${styles.segmented} ${styles[size]}`}>
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          className={styles.segment}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  hideLabel = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hideLabel?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={hideLabel ? label : undefined}
      className={styles.switch}
      onClick={() => onChange(!checked)}
    >
      <span className={styles.track} aria-hidden>
        <span className={styles.thumb} />
      </span>
      {!hideLabel && <span>{label}</span>}
    </button>
  );
}

/**
 * A number input that keeps what the user is typing and reports only valid numbers inside
 * [min, max]. Leaving the field restores the last valid value.
 */
export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  width = 72,
  hideLabel = false,
  inline = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  width?: number;
  hideLabel?: boolean;
  /** Label to the left of the input instead of above it. */
  inline?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);
  const shown = editing ? text : String(value);
  const commit = (raw: string) => {
    setText(raw);
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed)) return;
    if ((min !== undefined && parsed < min) || (max !== undefined && parsed > max)) return;
    onChange(parsed);
  };
  return (
    <span className={inline ? `${styles.field} ${styles.inline}` : styles.field}>
      <label htmlFor={id} className={hideLabel ? "visually-hidden" : styles.fieldLabel}>
        {label}
      </label>
      <span className={styles.inputWrap}>
        <input
          id={id}
          className={`${styles.input} num`}
          style={{ width }}
          type="number"
          inputMode="decimal"
          value={shown}
          min={min}
          max={max}
          step={step}
          onFocus={() => {
            setText(String(value));
            setEditing(true);
          }}
          onBlur={() => setEditing(false)}
          onChange={(event) => commit(event.target.value)}
        />
        {suffix && <span className={styles.suffix}>{suffix}</span>}
      </span>
    </span>
  );
}

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  hideLabel = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <span className={styles.field}>
      <label htmlFor={id} className={hideLabel ? "visually-hidden" : styles.fieldLabel}>
        {label}
      </label>
      <select id={id} className={styles.select} value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}

/** Coin image with a monogram fallback. Remount it (key by image) when the image changes. */
export function CoinAvatar({ image, symbol, size = 24, show = true }: { image: string | null; symbol: string | null; size?: number; show?: boolean }) {
  const [failed, setFailed] = useState(false);
  const monogram = (symbol ?? "?").replace(/^\$/, "").slice(0, 2).toUpperCase() || "?";
  if (!image || failed || !show) {
    return (
      <span className={styles.monogram} style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.36)) }} aria-hidden>
        {monogram}
      </span>
    );
  }
  return (
    <img
      className={styles.avatar}
      src={image}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

/** A shortened address that links out, with a copy button beside it. */
export function Address({ value, href, label }: { value: string; href?: string; label?: string | null }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_200);
    return () => clearTimeout(timer);
  }, [copied]);
  const text = label ?? shortAddress(value);
  return (
    <span className={styles.address}>
      {href ? (
        <a href={href} {...EXTERNAL} className={styles.addressText} title={value}>
          {text}
        </a>
      ) : (
        <span className={styles.addressText} title={value}>
          {text}
        </span>
      )}
      <button
        type="button"
        className={styles.copy}
        aria-label={copied ? "Copied" : `Copy ${value}`}
        title={copied ? "Copied" : "Copy address"}
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => setCopied(true));
        }}
      >
        <Icon icon={copied ? Check : Copy} size={14} />
      </button>
    </span>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles.empty}>
      <p className={styles.emptyTitle}>{title}</p>
      {children && <p className={styles.emptyText}>{children}</p>}
    </div>
  );
}

export function PanelHeader({ title, meta, children, id }: { title: string; meta?: ReactNode; children?: ReactNode; id?: string }) {
  return (
    <header className={styles.panelHeader}>
      <h2 className={styles.panelTitle} id={id}>
        {title}
      </h2>
      {meta && <span className={`${styles.panelMeta} num`}>{meta}</span>}
      {children && <div className={styles.panelTools}>{children}</div>}
    </header>
  );
}
