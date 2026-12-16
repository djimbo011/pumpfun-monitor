import { Pause, Play, RotateCcw } from "lucide-react";
import type { CSSProperties } from "react";
import { useState } from "react";
import type { StreamStatus } from "../../core/types.ts";
import { playbackTime, shortDateTime } from "../lib/money.ts";
import styles from "./ReplayBar.module.css";
import { Button, IconButton, Segmented } from "./ui.tsx";

const SPEEDS = [
  { value: 1, label: "1×" },
  { value: 2, label: "2×" },
  { value: 4, label: "4×" },
  { value: 8, label: "8×" },
] as const;

function nextSpeed(speed: number): number {
  const index = SPEEDS.findIndex((option) => option.value === speed);
  return SPEEDS[(index + 1) % SPEEDS.length]!.value;
}

/** Playback controls for a recorded session, with a plain note that the data is not live. */
export function ReplayBar({
  status,
  onPause,
  onResume,
  onRestart,
  onSeek,
  onSpeed,
  onGoLive,
  compact,
}: {
  status: StreamStatus;
  onPause: () => void;
  onResume: () => void;
  onRestart: () => void;
  onSeek: (position: number) => void;
  onSpeed: (speed: number) => void;
  onGoLive: () => void;
  compact: boolean;
}) {
  const [dragging, setDragging] = useState<number | null>(null);
  const replay = status.replay;
  if (status.state === "connecting" || status.state === "offline" || !replay) {
    return (
      <div className={styles.bar} role="region" aria-label="Recorded session">
        <span className={styles.note}>{status.error ? `The recording did not load: ${status.error}` : "Loading the recorded session"}</span>
        <Button size="sm" variant="ghost" className={styles.live} onClick={onGoLive}>
          Watch live
        </Button>
      </div>
    );
  }

  const position = dragging ?? replay.position;
  const ended = status.state === "finished";
  const commit = () => {
    if (dragging !== null) onSeek(dragging);
    setDragging(null);
  };

  return (
    <div className={styles.bar} role="region" aria-label="Recorded session">
      {ended ? (
        <IconButton label="Play again" icon={RotateCcw} onClick={onRestart} />
      ) : replay.paused ? (
        <IconButton label="Play" icon={Play} onClick={onResume} />
      ) : (
        <IconButton label="Pause" icon={Pause} onClick={onPause} />
      )}
      <input
        className={styles.scrubber}
        type="range"
        aria-label="Playback position"
        aria-valuetext={`${playbackTime(position)} of ${playbackTime(replay.duration)}`}
        min={0}
        max={replay.duration}
        step={1_000}
        value={position}
        style={{ "--played": `${(position / Math.max(1, replay.duration)) * 100}%` } as CSSProperties}
        onChange={(event) => setDragging(Number(event.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className={`${styles.time} num`}>
        {playbackTime(position)} / {playbackTime(replay.duration)}
      </span>
      {compact ? (
        <Button size="sm" variant="ghost" aria-label={`Playback speed ${replay.speed}×, change`} onClick={() => onSpeed(nextSpeed(replay.speed))}>
          {replay.speed}×
        </Button>
      ) : (
        <>
          <Segmented label="Playback speed" options={SPEEDS} value={replay.speed} onChange={onSpeed} size="sm" />
          <span className={styles.note}>
            Recorded {shortDateTime(status.since)} from {status.endpoint}
          </span>
          <Button size="sm" variant="ghost" className={styles.live} onClick={onGoLive}>
            Watch live
          </Button>
        </>
      )}
    </div>
  );
}
