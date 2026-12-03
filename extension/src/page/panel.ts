/** A small card over the chart: rule set, state of the day, any open trade, and the day's tally. */
import type { Alert } from "@trend/core/alerts";
import { istClock } from "@trend/core/session";
import { RULESETS } from "@trend/core/strategy";
import { points, type DayResult } from "@trend/core/types";

const NUM = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (n: number) => NUM.format(n);
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${fmt(Math.abs(n))}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

const CSS = `
:host { all: initial; }
.card { position: absolute; left: 10px; bottom: 34px; z-index: 4; min-width: 230px; max-width: 300px;
  font: 12px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif; line-height: 1.45;
  color: var(--fg); background: var(--bg); border: 1px solid var(--edge); border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0,0,0,.18); pointer-events: auto; overflow: hidden; }
.head { display: flex; align-items: center; gap: 6px; padding: 6px 10px; cursor: pointer; user-select: none;
  border-bottom: 1px solid var(--edge); font-weight: 600; }
.head .v { margin-left: auto; font-weight: 500; color: var(--muted); }
.body { padding: 6px 10px 8px; display: grid; gap: 4px; }
.collapsed .body { display: none; }
.collapsed .head { border-bottom: 0; }
.row { display: flex; justify-content: space-between; gap: 12px; }
.muted { color: var(--muted); }
.up { color: var(--up); } .down { color: var(--down); }
.open { border: 1px solid var(--edge); border-radius: 6px; padding: 4px 6px; display: grid; gap: 2px; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.dot.live { background: var(--up); }
.log { border-top: 1px solid var(--edge); margin-top: 2px; padding-top: 4px; display: grid; gap: 1px; }
.log .t { color: var(--muted); margin-right: 6px; }
.bell { font-weight: 500; color: var(--muted); }
`;

export type PanelInfo = {
  ruleset: string;
  x5: string; // X5 near-miss suffix, e.g. " + X5 ±2" (empty when off)
  headline: string; // e.g. "Live · 11:42" or the reason nothing is drawn
  live: boolean;
  result: DayResult | null;
  lastClose: number | null;
  recent: Alert[]; // newest first
  alerts: boolean; // alerts switched on
};

export class Panel {
  private host: HTMLDivElement | null = null;
  private root: ShadowRoot | null = null;
  private collapsed = false;
  private html = "";

  destroy() {
    this.host?.remove();
    this.host = null;
    this.root = null;
    this.html = "";
  }

  render(container: HTMLElement | null, info: PanelInfo, dark: boolean) {
    if (!container) return this.destroy();
    if (!this.host || !this.host.isConnected || this.host.parentElement !== container) {
      this.destroy();
      this.host = document.createElement("div");
      this.host.className = "trend-ext-panel";
      this.root = this.host.attachShadow({ mode: "open" });
      container.appendChild(this.host);
      this.root.addEventListener("click", (e) => {
        if ((e.target as HTMLElement).closest(".head")) {
          this.collapsed = !this.collapsed;
          this.html = "";
          this.render(container, info, dark);
        }
      });
    }
    const html = this.markup(info, dark);
    if (html === this.html) return;
    this.html = html;
    this.root!.innerHTML = html;
  }

  private markup(info: PanelInfo, dark: boolean) {
    const vars = dark
      ? "--fg:#e6edf3;--muted:#8b949e;--bg:rgba(19,23,34,.94);--edge:#2a2e39;--up:#3fbf7f;--down:#f0616d"
      : "--fg:#1f2328;--muted:#6e7781;--bg:rgba(255,255,255,.95);--edge:#e0e3eb;--up:#1f9d61;--down:#d63b3b";
    const rs = RULESETS[info.ruleset];
    const r = info.result;
    const rows: string[] = [`<div class="muted">${esc(info.headline)}</div>`];

    if (r) {
      rows.push(
        `<div class="row"><span>Start line</span><b>${fmt(r.anchor)}</b></div>`,
        `<div class="row muted"><span>${esc(r.combo.join(" → "))}</span><span>${esc(r.anchorSource)}</span></div>`,
      );
      if (r.open) {
        const t = r.open;
        const cls = t.side === "up" ? "up" : "down";
        const pnl = info.lastClose !== null ? points(t, info.lastClose) : null;
        rows.push(
          `<div class="open">
            <div class="row"><b class="${cls}">${t.side === "up" ? "▲ UP" : "▼ DOWN"} · ${t.rule}</b>
              <span>${pnl === null ? "" : `<b class="${pnl >= 0 ? "up" : "down"}">${signed(pnl)}</b>`}</span></div>
            <div class="row"><span class="muted">Entry ${istClock(t.entryTime)}</span><span>${fmt(t.entryPrice)}</span></div>
            <div class="row"><span class="muted">${t.takeProfit === t.target ? "Target" : "Take-profit"}</span><span class="up">${fmt(t.takeProfit)}</span></div>
            <div class="row"><span class="muted">Stop (close ${t.side === "down" ? "above" : "below"})</span><span class="down">${fmt(t.level)}</span></div>
          </div>`,
        );
      } else if (r.pending) {
        // E10: the next candle decides
        const p = r.pending;
        const cls = p.side === "up" ? "up" : "down";
        rows.push(
          `<div class="open">
            <div class="row"><b class="${cls}">${p.side === "up" ? "▲ UP" : "▼ DOWN"} signal · E10</b><span class="muted">${istClock(p.time)}</span></div>
            <div class="row"><span class="muted">Waiting for the next candle</span><span>${p.mode === "follow" ? "follow its color" : "same color only"}</span></div>
          </div>`,
        );
      } else {
        rows.push(`<div class="muted">No open trade</div>`);
      }
      const right = r.trades.filter((t) => t.outcome === "target").length;
      const wrong = r.trades.filter((t) => t.outcome === "failed").length;
      const eod = r.trades.length - right - wrong;
      const pts = r.trades.reduce((a, t) => a + points(t, t.exitPrice), 0);
      rows.push(
        `<div class="row"><span>Closed trades</span><span>${r.trades.length}
          <span class="muted">(<span class="up">${right}✓</span> <span class="down">${wrong}✗</span>${eod ? ` ${eod} EOD` : ""})</span></span></div>`,
        `<div class="row"><span>Points</span><b class="${pts >= 0 ? "up" : "down"}">${signed(pts)}</b></div>`,
      );
      const lastSkip = r.skipped[r.skipped.length - 1];
      if (lastSkip) {
        rows.push(
          `<div class="muted" title="${esc(lastSkip.reason)}">Last skip ${istClock(lastSkip.time)} · ${lastSkip.rule}: ${esc(lastSkip.reason)}</div>`,
        );
      }
    }

    if (info.recent.length) {
      const items = info.recent
        .map((a) => `<div><span class="t">${istClock(a.time)}</span>${esc(a.title)}</div>`)
        .join("");
      rows.push(`<div class="log"><div class="muted">Recent alerts</div>${items}</div>`);
    }

    return `<style>:host{${vars}} ${CSS}</style>
      <div class="card ${this.collapsed ? "collapsed" : ""}">
        <div class="head"><span class="dot ${info.live ? "live" : ""}"></span>Trend
          <span class="bell" title="Alerts ${info.alerts ? "on" : "off"}">${info.alerts ? "🔔" : "🔕"}</span>
          <span class="v">${esc(rs ? `${rs.id} · ${rs.name}` : info.ruleset)}${esc(info.x5)} ${this.collapsed ? "▸" : "▾"}</span></div>
        <div class="body">${rows.join("")}</div>
      </div>`;
  }
}
