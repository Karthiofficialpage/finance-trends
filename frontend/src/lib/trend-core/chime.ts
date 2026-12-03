/** A short chime for alerts (Web Audio, no files). Shared by the web app and the extension. */
import type { Alert, Tone } from "./alerts";

let audio: AudioContext | null = null;

/** A short chime: rising for an entry, two notes for an exit, one soft note otherwise. */
export function chime(kind: Alert["kind"], tone: Tone) {
  // Before the first click or key press on the page Chrome blocks sound, and creating or resuming an
  // AudioContext then logs a warning (shown on the extension's Errors page). Skip quietly instead.
  if (typeof navigator !== "undefined" && navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const ctx = audio;
    const notes =
      kind === "entry"
        ? tone === "down"
          ? [880, 660]
          : [660, 880]
        : kind === "exit"
          ? tone === "good"
            ? [784, 1047]
            : [523, 392]
          : [740];
    notes.forEach((f, i) => {
      const t = ctx.currentTime + i * 0.16;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  } catch {
    // audio not allowed yet (no click on the page since it loaded): the card still shows
  }
}

// Chrome only lets a page play sound after the user has interacted with it once.
if (typeof window !== "undefined") {
  const unlock = () => {
    try {
      audio ??= new AudioContext();
      void audio.resume();
    } catch {
      /* ignore */
    }
  };
  for (const ev of ["pointerdown", "keydown"]) window.addEventListener(ev, unlock, { capture: true });
}
