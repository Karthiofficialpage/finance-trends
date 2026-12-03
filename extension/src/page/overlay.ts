/**
 * A transparent canvas laid over TradingView's main pane. It never touches the chart's drawings
 * or saved layout; it only paints. Same visual language as the web app's overlay
 * (frontend/src/components/strategy/overlay.ts).
 */
import type { Gap } from "@trend/core/fvg";
import { GRID, TRIGGER } from "@trend/core/strategy";
import { triggerDistance, type Bar, type DayResult, type OpenTrade } from "@trend/core/types";
import type { Layers } from "../shared";
import type { TvChart } from "./tv";

type Palette = {
  fg: string;
  muted: string;
  panel: string;
  level: string;
  anchor: string;
  zone: string;
  zoneEdge: string;
  up: string;
  down: string;
  eod: string;
};

const LIGHT: Palette = {
  fg: "#1f2328",
  muted: "#6e7781",
  panel: "#ffffff",
  level: "#c48a1a",
  anchor: "#c0661b",
  zone: "rgba(56,120,220,0.07)",
  zoneEdge: "rgba(56,120,220,0.45)",
  up: "#1f9d61",
  down: "#d63b3b",
  eod: "#7d7d7d",
};

const DARK: Palette = {
  fg: "#e6edf3",
  muted: "#8b949e",
  panel: "#131722",
  level: "#d9b25a",
  anchor: "#f2c94c",
  zone: "rgba(110,160,240,0.09)",
  zoneEdge: "rgba(110,160,240,0.5)",
  up: "#3fbf7f",
  down: "#f0616d",
  eod: "#9a9a9a",
};

export type Scene = {
  result: DayResult | null;
  bars: Bar[]; // the session's closed candles
  index: Map<number, number>; // bar time -> chart bar index
  levels: number[];
  gaps: Gap[]; // E5 fair value gaps (drawn when layers.fvg is on)
  layers: Layers;
};

/** Longest box, in candles, for a fair value gap no entry used (same as the web app). */
const GAP_SPAN = 12;

const FONT = "11px -apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, sans-serif";
const SMALL = "10px -apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, sans-serif";
const NUM = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (n: number) => NUM.format(n);

type Rect = { l: number; t: number; r: number; b: number };
const hits = (a: Rect, b: Rect) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

/** Label pill near (x, dotY), pushed outward in `dir` until it clears earlier labels. */
function pill(
  ctx: CanvasRenderingContext2D,
  placed: Rect[],
  text: string,
  x: number,
  dotY: number,
  dir: number,
  fg: string,
  bg: string,
  edge: string,
) {
  ctx.font = FONT;
  const w = ctx.measureText(text).width + 10;
  const h = 16;
  const left = x - w / 2;
  let y = dotY + dir * 18;
  for (let step = 0; step < 6; step++) {
    const r = { l: left - 2, t: y - h / 2 - 1, r: left + w + 2, b: y + h / 2 + 1 };
    if (!placed.some((p) => hits(p, r))) break;
    y += dir * (h + 2);
  }
  placed.push({ l: left, t: y - h / 2, r: left + w, b: y + h / 2 });
  if (Math.abs(y - dotY) > 20) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, dotY + dir * 6);
    ctx.lineTo(x, y - (dir * h) / 2);
    ctx.stroke();
  }
  ctx.fillStyle = bg;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(left, y - h / 2, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5);
}

const hline = (ctx: CanvasRenderingContext2D, y: number, x0: number, x1: number) => {
  ctx.beginPath();
  ctx.moveTo(x0, Math.round(y) + 0.5);
  ctx.lineTo(x1, Math.round(y) + 0.5);
  ctx.stroke();
};

export class Overlay {
  private canvas: HTMLCanvasElement | null = null;
  private host: HTMLCanvasElement | null = null;
  private key = "";

  constructor(private readonly tv: () => TvChart | null) {}

  destroy() {
    this.canvas?.remove();
    this.canvas = null;
    this.host = null;
    this.key = "";
  }

  /** Repaints if the scene or the visible area changed since the last paint. */
  paint(scene: Scene | null, sceneVersion: number) {
    const tv = this.tv();
    const host = tv?.paneCanvas() ?? null;
    if (!tv || !host || !host.parentElement || !scene) {
      this.destroy();
      return;
    }
    if (host !== this.host || !this.canvas?.isConnected) this.mount(host);
    const canvas = this.canvas as HTMLCanvasElement;

    const w = host.clientWidth;
    const h = host.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const key = `${sceneVersion}|${tv.viewKey()}|${w}x${h}@${dpr}|${tv.isDark()}`;
    if (key === this.key) return;
    this.key = key;

    Object.assign(canvas.style, {
      left: `${host.offsetLeft}px`,
      top: `${host.offsetTop}px`,
      width: `${w}px`,
      height: `${h}px`,
    });
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    this.draw(ctx, tv, scene, w, h, tv.isDark() ? DARK : LIGHT);
  }

  private mount(host: HTMLCanvasElement) {
    this.canvas?.remove();
    const c = document.createElement("canvas");
    c.className = "trend-ext-overlay";
    Object.assign(c.style, { position: "absolute", pointerEvents: "none", zIndex: "3" });
    host.parentElement!.appendChild(c);
    this.canvas = c;
    this.host = host;
    this.key = "";
  }

  private draw(ctx: CanvasRenderingContext2D, tv: TvChart, s: Scene, W: number, H: number, c: Palette) {
    const r = s.result;
    const X = (t: number) => {
      const i = s.index.get(t);
      return i === undefined ? null : tv.x(i);
    };
    const Y = (p: number) => tv.y(p);
    const half = Math.max(tv.barSpacing() / 2, 2);

    // the opening combo (09:15, 09:16)
    if (s.bars.length >= 2) {
      const a = X(s.bars[0].time);
      const b = X(s.bars[1].time);
      if (a !== null && b !== null) {
        ctx.fillStyle = c.anchor;
        ctx.globalAlpha = 0.1;
        ctx.fillRect(a - half, 0, b - a + 2 * half, H);
        ctx.globalAlpha = 1;
      }
    }
    if (!r) return;

    const xStart = X(s.bars[0].time) ?? 0;
    const left = Math.max(0, xStart - half);

    if (s.layers.levels) {
      for (const L of s.levels) {
        const y = Y(L);
        const yHi = Y(L + TRIGGER);
        const yLo = Y(L - TRIGGER);
        if (y === null || yHi === null || yLo === null) continue;
        if (yLo < -20 || yHi > H + 20) continue;
        ctx.fillStyle = c.zone;
        ctx.fillRect(left, yHi, W - left, yLo - yHi);
        ctx.strokeStyle = c.zoneEdge;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        hline(ctx, yHi, left, W);
        hline(ctx, yLo, left, W);
        ctx.setLineDash([]);

        const isAnchor = Math.abs(L - r.anchor) < 1e-6;
        ctx.strokeStyle = isAnchor ? c.anchor : c.level;
        ctx.lineWidth = isAnchor ? 2 : 1;
        hline(ctx, y, left, W);
        if (s.layers.labels) {
          const k = Math.round((L - r.anchor) / GRID);
          const text = isAnchor
            ? `START ${fmt(L)} · ${r.anchorSource}`
            : `${k > 0 ? "+" : "−"}${Math.abs(k) * GRID}  ${fmt(L)}`;
          ctx.font = isAnchor ? `600 ${FONT}` : FONT;
          ctx.fillStyle = isAnchor ? c.anchor : c.level;
          ctx.textAlign = "left";
          ctx.textBaseline = "bottom";
          ctx.fillText(text, left + 6, y - 3);
        }
      }
    }

    const placed: Rect[] = [];

    if (s.layers.fvg) {
      // E5: the gap an entry used runs until it is filled (solid); the others are short and dashed
      for (const g of s.gaps) {
        const x1 = X(g.start);
        const x2 = X(g.used ? g.end : Math.min(g.end, g.start + GAP_SPAN * 60)) ?? X(s.bars[s.bars.length - 1].time);
        const yt = Y(g.top);
        const yb = Y(g.bottom);
        if (x1 === null || x2 === null || yt === null || yb === null) continue;
        const col = g.side === "up" ? c.up : c.down;
        const l = x1 - half;
        const w = x2 - x1 + 2 * half;
        ctx.fillStyle = col;
        ctx.globalAlpha = g.used ? 0.3 : g.filled ? 0.07 : 0.14;
        ctx.fillRect(l, yt, w, yb - yt);
        ctx.globalAlpha = g.used ? 1 : 0.45;
        ctx.strokeStyle = col;
        ctx.lineWidth = g.used ? 1.5 : 1;
        ctx.setLineDash(g.used ? [] : [3, 3]);
        ctx.strokeRect(Math.round(l) + 0.5, Math.round(yt) + 0.5, Math.round(w), Math.round(yb - yt));
        ctx.setLineDash([]);
        if (s.layers.labels && (g.used || w > 40)) {
          ctx.globalAlpha = g.used ? 1 : 0.7;
          ctx.font = g.used ? `600 ${SMALL}` : SMALL;
          ctx.fillStyle = col;
          ctx.textAlign = "left";
          ctx.textBaseline = g.side === "up" ? "top" : "bottom";
          ctx.fillText(`FVG ${g.side === "up" ? "▲" : "▼"}${g.used ? " E5" : ""}`, l + 3, g.side === "up" ? yb + 2 : yt - 2);
        }
        ctx.globalAlpha = 1;
      }
    }

    if (s.layers.zones) {
      for (const z of r.zones) {
        const x1 = X(z.start);
        const x2 = X(z.end);
        const yt = Y(z.top);
        const yb = Y(z.bottom);
        if (x1 === null || x2 === null || yt === null || yb === null) continue;
        const res = z.kind === "resistance";
        const col = res ? c.down : c.up;
        ctx.globalAlpha = 0.12;
        ctx.fillStyle = col;
        ctx.fillRect(x1, yt, Math.max(x2 - x1, 4), yb - yt);
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.setLineDash(z.endReason === "broken" ? [3, 3] : []);
        ctx.strokeRect(Math.round(x1) + 0.5, Math.round(yt) + 0.5, Math.max(x2 - x1, 4), yb - yt);
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        for (const o of z.occurrences) {
          const x = X(o.time);
          const y = Y(o.price);
          if (x === null || y === null) continue;
          const third = o.n >= 3;
          const dir = res ? -1 : 1;
          const sz = third ? 6 : 4.5;
          const cy = y + dir * (sz + 4);
          ctx.beginPath();
          ctx.moveTo(x - sz, cy + (dir * sz) / 2);
          ctx.lineTo(x + sz, cy + (dir * sz) / 2);
          ctx.lineTo(x, cy - (dir * sz) / 2);
          ctx.closePath();
          ctx.fillStyle = third ? col : c.panel;
          ctx.fill();
          ctx.strokeStyle = third ? col : c.muted;
          ctx.lineWidth = 1.25;
          ctx.stroke();
          if (s.layers.labels) {
            ctx.font = third ? `600 ${SMALL}` : SMALL;
            ctx.fillStyle = third ? col : c.muted;
            ctx.textAlign = "center";
            ctx.textBaseline = res ? "bottom" : "top";
            ctx.fillText(third ? `${o.n} ${res ? "R" : "S"}` : String(o.n), x, cy + dir * (sz / 2 + 2));
          }
        }
      }
    }

    if (s.layers.skips) {
      for (const k of r.skipped) {
        const x = X(k.time);
        const y = Y(k.price);
        const yl = Y(k.level);
        if (x === null || y === null || yl === null) continue;
        ctx.strokeStyle = c.muted;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(x, yl);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.setLineDash([]);
        const rad = 5;
        ctx.fillStyle = c.panel;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        const d = rad * 0.55;
        ctx.beginPath();
        ctx.moveTo(x - d, y - d);
        ctx.lineTo(x + d, y + d);
        ctx.moveTo(x + d, y - d);
        ctx.lineTo(x - d, y + d);
        ctx.stroke();
        if (s.layers.labels) {
          const off = k.side === "up" ? -1 : 1;
          const sign = k.side === "up" ? "+" : "−";
          const dist = triggerDistance(k.side, k.level, k.price);
          pill(ctx, placed, `${k.rule} ${sign}${dist.toFixed(2)}`, x, y, off, c.muted, c.panel, c.muted);
        }
      }
    }

    if (s.layers.trades) {
      const tone = { target: c.up, failed: c.down, eod: c.eod } as const;
      r.trades.forEach((t, i) => {
        const xe = X(t.entryTime);
        const xx = X(t.exitTime);
        const yl = Y(t.level);
        const ye = Y(t.entryPrice);
        const yx = Y(t.exitPrice);
        const yt = Y(t.takeProfit); // X5: where a win actually fills
        if (xe === null || xx === null || yl === null || ye === null || yx === null || yt === null) return;
        const col = tone[t.outcome];
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        hline(ctx, yt, xe, Math.max(xx, xe + 6));
        ctx.setLineDash([]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(xe, ye);
        ctx.lineTo(xx, yx);
        ctx.stroke();
        ctx.fillStyle = c.panel;
        ctx.beginPath();
        ctx.arc(xx, yx, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        this.entry(ctx, c, xe, ye, yl, col, t.rule === "E1");
        if (s.layers.labels) {
          const off = t.side === "up" ? -1 : 1;
          const sign = t.side === "up" ? "+" : "−";
          const tag = t.rule !== "E1" ? t.rule : `${sign}${triggerDistance(t.side, t.level, t.entryPrice).toFixed(2)}`;
          pill(ctx, placed, `#${i + 1} ${tag}`, xe, ye, off, c.fg, c.panel, col);
        }
      });
      if (r.open) this.openTrade(ctx, c, r.open, r.trades.length + 1, X, Y, W, placed, s.layers.labels);
    }
  }

  /** Entry dot, with the measured move from the broken level for grid entries. */
  private entry(
    ctx: CanvasRenderingContext2D,
    c: Palette,
    x: number,
    y: number,
    yl: number,
    col: string,
    measured: boolean,
  ) {
    if (measured) {
      ctx.strokeStyle = c.fg;
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yl);
      ctx.lineTo(x, y);
      const dir = y > yl ? 1 : -1;
      ctx.moveTo(x - 3.5, y - dir * 5);
      ctx.lineTo(x, y);
      ctx.lineTo(x + 3.5, y - dir * 5);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = col;
    ctx.strokeStyle = c.panel;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  /** A running trade: target and stop lines run to the right edge so they stay in view. */
  private openTrade(
    ctx: CanvasRenderingContext2D,
    c: Palette,
    t: OpenTrade,
    n: number,
    X: (t: number) => number | null,
    Y: (p: number) => number | null,
    W: number,
    placed: Rect[],
    labels: boolean,
  ) {
    const xe = X(t.entryTime);
    const ye = Y(t.entryPrice);
    const yt = Y(t.takeProfit);
    const yl = Y(t.level);
    if (xe === null || ye === null || yt === null || yl === null) return;
    const col = t.side === "up" ? c.up : c.down;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = c.up;
    hline(ctx, yt, xe, W);
    ctx.strokeStyle = c.down;
    hline(ctx, yl, xe, W);
    ctx.setLineDash([]);
    this.entry(ctx, c, xe, ye, yl, col, t.rule === "E1");
    if (!labels) return;
    ctx.font = `600 ${FONT}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = c.up;
    ctx.fillText(t.takeProfit === t.target ? `TARGET ${fmt(t.target)}` : `TAKE-PROFIT ${fmt(t.takeProfit)} (target ${fmt(t.target)})`, W - 8, yt - 3);
    ctx.fillStyle = c.down;
    const stop = t.side === "down" ? "close above" : "close below";
    ctx.fillText(`STOP ${fmt(t.level)} (${stop})`, W - 8, yl - 3);
    const sign = t.side === "up" ? "▲" : "▼";
    pill(ctx, placed, `#${n} ${sign} OPEN`, xe, ye, t.side === "up" ? -1 : 1, c.fg, c.panel, col);
  }
}
