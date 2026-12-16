let context: AudioContext | null = null;

/** Creates or wakes the audio context. Browsers allow this only inside a user gesture. */
export function unlockSound(): void {
  context ??= new AudioContext();
  if (context.state === "suspended") void context.resume();
}

/** Two short, quiet tones. Silent until `unlockSound` ran once. */
export function chime(): void {
  if (!context || context.state !== "running") return;
  const start = context.currentTime;
  [880, 660].forEach((frequency, i) => {
    const oscillator = context!.createOscillator();
    const gain = context!.createGain();
    const at = start + i * 0.09;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.08, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.08);
    oscillator.connect(gain).connect(context!.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.09);
  });
}
