/** Detailed alert cards in the chart's top-right corner, and a short chime. */
import type { Alert, Tone } from "../core/alerts";
import { istClock } from "../core/session";

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
const AUTO_HIDE_MS = 30_000; // non-sticky cards (start line, skips, zones)
const MAX_CARDS = 5;

const CSS = `
:host { all: initial; }
.stack { position: absolute; top: 8px; right: 8px; z-index: 5; width: 330px; max-width: calc(100% - 16px);
  display: grid; gap: 8px; pointer-events: none;
  font: 12px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif; line-height: 1.4; }
.card { pointer-events: auto; color: var(--fg); background: var(--bg); border: 1px solid var(--edge);
  border-left: 4px solid var(--tone); border-radius: 8px; box-shadow: 0 6px 20px rgba(0,0,0,.22);
  padding: 8px 10px 9px; animation: in .18s ease-out; }
@keyframes in { from { transform: translateY(-6px); opacity: 0; } to { transform: none; opacity: 1; } }
.top { display: flex; align-items: baseline; gap: 8px; }
.title { font-weight: 700; font-size: 13px; color: var(--tone); }
.when { margin-left: auto; color: var(--muted); white-space: nowrap; }
.x { border: 0; background: none; color: var(--muted); cursor: pointer; font-size: 15px; line-height: 1; padding: 0 0 0 4px; }
.x:hover { color: var(--fg); }
.tag { display: inline-block; margin-top: 2px; font-size: 11px; color: var(--muted); }
table { border-collapse: collapse; margin-top: 6px; width: 100%; }
td { padding: 2px 0; vertical-align: top; }
td:first-child { color: var(--muted); padding-right: 10px; white-space: nowrap; width: 1%; }
.all { justify-self: end; pointer-events: auto; border: 1px solid var(--edge); background: var(--bg); color: var(--muted);
  border-radius: 6px; padding: 2px 8px; cursor: pointer; font: inherit; font-size: 11px; }
`;

type Palette = Record<"fg" | "muted" | "bg" | "edge", string> & Record<Tone, string>;
const LIGHT: Palette = {
  fg: "#1f2328", muted: "#6e7781", bg: "rgba(255,255,255,.97)", edge: "#e0e3eb",
  up: "#1f9d61", down: "#d63b3b", good: "#1f9d61", bad: "#d63b3b", neutral: "#c0661b",
};
const DARK: Palette = {
  fg: "#e6edf3", muted: "#8b949e", bg: "rgba(19,23,34,.97)", edge: "#2a2e39",
  up: "#3fbf7f", down: "#f0616d", good: "#3fbf7f", bad: "#f0616d", neutral: "#f2c94c",
};

type Card = { alert: Alert; shownAt: number };

export class AlertCards {
  private host: HTMLDivElement | null = null;
  private root: ShadowRoot | null = null;
  private cards: Card[] = [];
  private dark = false;

  show(container: HTMLElement | null, alerts: Alert[], dark: boolean) {
    if (!container) return;
    this.dark = dark;
    this.mount(container);
    const now = Date.now();
    for (const a of alerts) {
      this.cards = this.cards.filter((c) => c.alert.id !== a.id);
      this.cards.unshift({ alert: a, shownAt: now });
    }
    // keep every sticky card if possible; drop the oldest non-sticky ones first
    while (this.cards.length > MAX_CARDS) {
      const i = this.cards.map((c) => c.alert.sticky).lastIndexOf(false);
      this.cards.splice(i >= 0 ? i : this.cards.length - 1, 1);
    }
    this.render();
  }

  /** Called every tick: moves the cards with the chart and hides expired ones. */
  refresh(container: HTMLElement | null, dark: boolean) {
    if (!container) return this.destroy();
    const before = this.cards.length;
    const now = Date.now();
    this.cards = this.cards.filter((c) => c.alert.sticky || now - c.shownAt < AUTO_HIDE_MS);
    if (this.host && this.host.parentElement !== container) this.mount(container, true);
    if (before !== this.cards.length || dark !== this.dark) {
      this.dark = dark;
      this.render();
    }
  }

  destroy() {
    this.host?.remove();
    this.host = null;
    this.root = null;
  }

  private mount(container: HTMLElement, force = false) {
    if (this.host && this.host.isConnected && this.host.parentElement === container && !force) return;
    this.host?.remove();
    this.host = document.createElement("div");
    this.host.className = "trend-ext-alerts";
    this.root = this.host.attachShadow({ mode: "open" });
    container.appendChild(this.host);
    this.root.addEventListener("click", (e) => {
      const el = e.target as HTMLElement;
      if (el.closest(".all")) this.cards = [];
      const x = el.closest<HTMLElement>(".x");
      if (x) this.cards = this.cards.filter((c) => c.alert.id !== x.dataset.id);
      if (x || el.closest(".all")) this.render();
    });
    this.render();
  }

  private render() {
    if (!this.root) return;
    const p = this.dark ? DARK : LIGHT;
    const vars = Object.entries(p)
      .map(([k, v]) => `--${k}:${v}`)
      .join(";");
    const cards = this.cards
      .map(({ alert: a }) => {
        const rows = a.details.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("");
        return `<div class="card" style="--tone:var(--${a.tone})">
          <div class="top"><span class="title">${esc(a.title)}</span>
            <span class="when">${istClock(a.time)} IST</span>
            <button class="x" data-id="${esc(a.id)}" title="Dismiss">×</button></div>
          ${a.catchUp ? `<span class="tag">Already running when the chart opened</span>` : ""}
          ${rows ? `<table>${rows}</table>` : ""}
        </div>`;
      })
      .join("");
    const all = this.cards.length > 1 ? `<button class="all">Dismiss all</button>` : "";
    this.root.innerHTML = `<style>:host{${vars}} ${CSS}</style><div class="stack">${all}${cards}</div>`;
  }
}

let audio: AudioContext | null = null;

/** A short chime: rising for an entry, two notes for an exit, one soft note otherwise. */
export function chime(kind: Alert["kind"], tone: Tone) {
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
window.addEventListener(
  "pointerdown",
  () => {
    try {
      audio ??= new AudioContext();
      void audio.resume();
    } catch {
      /* ignore */
    }
  },
  { capture: true },
);
