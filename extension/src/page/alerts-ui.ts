/** Detailed alert cards in the chart's top-right corner, and a short chime. */
import type { Alert } from "@trend/core/alerts";
export { chime } from "@trend/core/chime";
import { istClock } from "@trend/core/session";

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
const AUTO_HIDE_MS = 30_000; // non-sticky cards (start line, skips, zones)
const MAX_CARDS = 4;

// Same look as the web app's alert card (shadcn Card): neutral surface, colour only on the action
// and the numbers. The newest alert is shown in full, older ones collapse to one line.
export const CSS = `
:host { all: initial; }
.stack { position: absolute; top: 10px; right: 10px; z-index: 5; width: 344px; max-width: calc(100% - 20px);
  max-height: calc(100% - 20px); overflow: hidden; display: flex; flex-direction: column; gap: 8px; pointer-events: none;
  font: 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.4; color: var(--fg); }
.card { pointer-events: auto; flex-shrink: 0; background: var(--card); border-radius: 12px; padding: 12px;
  box-shadow: 0 0 0 1px var(--ring), 0 8px 24px rgba(0,0,0,.18); display: grid; gap: 10px; animation: in .18s ease-out; }
@keyframes in { from { transform: translateY(-4px); opacity: 0; } to { transform: none; opacity: 1; } }
.head { display: flex; align-items: center; gap: 10px; }
.tile { width: 36px; height: 36px; border-radius: 9px; display: grid; place-items: center; flex-shrink: 0; font-size: 17px; font-weight: 700; }
.tile.up { background: var(--up-bg); color: var(--up); } .tile.down { background: var(--down-bg); color: var(--down); }
.tile.info { background: var(--muted-bg); color: var(--muted); }
.ttl { min-width: 0; flex: 1; }
.t1 { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-weight: 600; font-size: 14px; }
.t2 { color: var(--muted); font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; margin-top: 2px; }
.badge { font: 600 11px ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .04em; padding: 2px 7px; border-radius: 999px; }
.badge.up { background: var(--up-bg); color: var(--up); } .badge.down { background: var(--down-bg); color: var(--down); }
.key { font: 600 13px ui-monospace, SFMono-Regular, Menlo, monospace; }
.x { border: 0; background: none; color: var(--muted); cursor: pointer; font-size: 16px; line-height: 1; padding: 4px; border-radius: 6px; align-self: flex-start; }
.x:hover { color: var(--fg); background: var(--muted-bg); }
.box { background: var(--muted-bg); border-radius: 9px; padding: 10px 12px; }
.grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.lbl { font-size: 10.5px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); }
.num { font: 600 15px ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
.big { font: 600 24px ui-monospace, SFMono-Regular, Menlo, monospace; }
.sub { font: 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); }
.up-t { color: var(--up); } .down-t { color: var(--down); }
.row { display: flex; justify-content: space-between; align-items: baseline; font-size: 12px; }
.bar { display: flex; height: 6px; border-radius: 99px; overflow: hidden; background: var(--muted-bg); margin-top: 6px; }
.bar .r { background: var(--down); opacity: .7; } .bar .w { background: var(--up); opacity: .7; }
.sep { height: 1px; background: var(--ring); }
.why { font-size: 12px; color: var(--muted); line-height: 1.5; } .why b { color: var(--fg); font-weight: 600; }
.rows { display: grid; grid-template-columns: auto 1fr; gap: 3px 12px; font-size: 12px; } .rows dt { color: var(--muted); }
.tag { font-size: 11px; color: var(--muted); }
.all { align-self: flex-end; pointer-events: auto; border: 0; box-shadow: 0 0 0 1px var(--ring); background: var(--card); color: var(--muted);
  border-radius: 7px; padding: 3px 9px; cursor: pointer; font: inherit; font-size: 11.5px; }
`;

type Palette = Record<"fg" | "muted" | "card" | "ring" | "up" | "down" | "upBg" | "downBg" | "mutedBg", string>;
export const LIGHT: Palette = {
  fg: "#1f2328", muted: "#6b7280", card: "#ffffff", ring: "rgba(15,23,42,.10)",
  up: "#16a34a", down: "#dc2626", upBg: "rgba(22,163,74,.12)", downBg: "rgba(220,38,38,.10)", mutedBg: "rgba(15,23,42,.045)",
};
export const DARK: Palette = {
  fg: "#e7e9ee", muted: "#9aa0aa", card: "#16181d", ring: "rgba(255,255,255,.10)",
  up: "#3ecf7d", down: "#f2646e", upBg: "rgba(62,207,125,.14)", downBg: "rgba(242,100,110,.14)", mutedBg: "rgba(255,255,255,.05)",
};

const NUM = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const f = (n: number) => NUM.format(n);
const sg = (n: number) => `${n >= 0 ? "+" : "−"}${f(Math.abs(n))}`;

export function cardHtml(a: Alert, compact: boolean): string {
  const o = a.order;
  const x = `<button class="x" data-id="${esc(a.id)}" title="Dismiss">×</button>`;
  if (!o) {
    const rows = a.details.map(([k, v]) => `<dt>${esc(k)}</dt><dd style="margin:0">${esc(v)}</dd>`).join("");
    return `<div class="card"><div class="head"><span class="tile info">i</span>
      <div class="ttl"><div class="t1">${esc(a.title)}</div><div class="t2">${istClock(a.time)} IST</div></div>${x}</div>
      ${!compact && rows ? `<dl class="rows" style="margin:0">${rows}</dl>` : ""}</div>`;
  }
  const side = o.action === "BUY" ? "up" : "down";
  const enter = o.intent === "enter";
  const pts = o.points ?? 0;
  const what = enter
    ? `Enter ${o.position}`
    : `Exit ${o.position} · ${o.outcome === "target" ? "target hit" : o.outcome === "failed" ? "stop hit" : "end of day"}`;
  const tileTone = enter ? (o.position === "long" ? "up" : "down") : pts >= 0 ? "up" : "down";
  const glyph = enter ? (o.position === "long" ? "↗" : "↘") : o.outcome === "target" ? "✓" : o.outcome === "failed" ? "✕" : "◷";
  const key = enter
    ? `<span class="key" style="color:var(--muted)">@ ${f(o.entry)}</span>`
    : `<span class="key ${pts >= 0 ? "up-t" : "down-t"}">${sg(pts)}</span>`;
  const head = `<div class="head"><span class="tile ${tileTone}">${glyph}</span>
    <div class="ttl"><div class="t1"><span class="badge ${side}">${o.action}</span>${esc(what)}${compact ? key : ""}</div>
    <div class="t2">${istClock(a.time)} IST · ${esc(o.rule)} · ${esc(o.ruleset)}</div>
    ${a.catchUp ? `<div class="tag">Still open from earlier</div>` : ""}</div>${x}</div>`;
  if (compact) return `<div class="card">${head}</div>`;

  const total = o.reward + o.risk || 1;
  const body = enter
    ? `<div class="box grid3">
         <div><div class="lbl">Entry</div><div class="num">${f(o.entry)}</div><div class="sub">at close</div></div>
         <div><div class="lbl">Target</div><div class="num up-t">${f(o.target)}</div><div class="sub">+${f(o.reward)} pts</div></div>
         <div><div class="lbl">Stop</div><div class="num down-t">${f(o.stop)}</div><div class="sub">−${f(o.risk)} pts</div></div>
       </div>
       <div><div class="row"><span style="color:var(--muted)">Reward : risk</span>
         <span class="key">${o.risk > 0 ? `${(o.reward / o.risk).toFixed(1)} : 1` : "—"}</span></div>
         <div class="bar"><div class="r" style="width:${(o.risk / total) * 100}%"></div><div class="w" style="width:${(o.reward / total) * 100}%"></div></div></div>
       <div class="sep"></div>
       <div class="why"><b>Why:</b> ${esc(o.reason)}. Exit when a candle <b>closes ${o.position === "long" ? "below" : "above"} ${f(o.stop)}</b>, or when price touches ${f(o.target)}.</div>`
    : `<div class="box" style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px">
         <div><div class="lbl">Result</div><div class="big ${pts >= 0 ? "up-t" : "down-t"}">${sg(pts)} <span style="font-size:13px;font-weight:400">pts</span></div></div>
         <div class="sub" style="text-align:right">${f(o.entry)} → <span style="color:var(--fg)">${f(o.price)}</span><br>held ${o.heldMin} min</div>
       </div>
       <div class="row"><span style="color:var(--muted)">Today</span>
         <span class="key"><span class="${(o.dayPoints ?? 0) >= 0 ? "up-t" : "down-t"}">${sg(o.dayPoints ?? 0)} pts</span>
         <span style="color:var(--muted);font-weight:400"> · ${o.dayTrades} trade${o.dayTrades === 1 ? "" : "s"}</span></span></div>
       <div class="sep"></div>
       <div class="why"><b>Why:</b> ${esc(o.reason)}.</div>`;
  return `<div class="card">${head}${body}</div>`;
}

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
    const vars = `--fg:${p.fg};--muted:${p.muted};--card:${p.card};--ring:${p.ring};--up:${p.up};--down:${p.down};--up-bg:${p.upBg};--down-bg:${p.downBg};--muted-bg:${p.mutedBg}`;
    const cards = this.cards.map(({ alert }, i) => cardHtml(alert, i > 0)).join("");
    const all = this.cards.length > 1 ? `<button class="all">Dismiss all</button>` : "";
    this.root.innerHTML = `<style>:host{${vars}} ${CSS}</style><div class="stack">${all}${cards}</div>`;
  }
}
