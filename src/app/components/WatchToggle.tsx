import { Star } from "lucide-react";
import styles from "./WatchToggle.module.css";

/** Star button that adds a coin to the watchlist or removes it. */
export function WatchToggle({ watched, name, onToggle }: { watched: boolean; name: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={styles.star}
      aria-pressed={watched}
      aria-label={watched ? `Remove ${name} from watchlist` : `Add ${name} to watchlist`}
      title={watched ? "On your watchlist" : "Watch"}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <Star size={14} strokeWidth={1.5} fill={watched ? "currentColor" : "none"} aria-hidden />
    </button>
  );
}
