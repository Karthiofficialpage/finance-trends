import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";

type CanvasRenderingTarget2D = Parameters<IPrimitivePaneRenderer["draw"]>[0];

export type Tool =
  | "cursor"
  | "trend"
  | "ray"
  | "extended"
  | "hline"
  | "hray"
  | "vline"
  | "rect"
  | "fib"
  | "measure"
  | "long"
  | "short"
  | "text";

export type ToolInfo = { id: Tool; label: string; points: 1 | 2; hint: string };

export const TOOLS: ToolInfo[] = [
  { id: "trend", label: "Trend line", points: 2, hint: "Click two points" },
  { id: "ray", label: "Ray", points: 2, hint: "Click the start, then a point it passes through" },
  { id: "extended", label: "Extended line", points: 2, hint: "Click two points; it runs on both ways" },
  { id: "hline", label: "Horizontal line", points: 1, hint: "Click a price" },
  { id: "hray", label: "Horizontal ray", points: 1, hint: "Click where it starts" },
  { id: "vline", label: "Vertical line", points: 1, hint: "Click a candle" },
  { id: "rect", label: "Rectangle", points: 2, hint: "Click two opposite corners" },
  { id: "fib", label: "Fib retracement", points: 2, hint: "Click the swing start, then its end" },
  { id: "measure", label: "Measure", points: 2, hint: "Click two points: points, % and candles between them" },
  { id: "long", label: "Long position", points: 2, hint: "Click the entry, then the target (stop mirrors it)" },
  { id: "short", label: "Short position", points: 2, hint: "Click the entry, then the target (stop mirrors it)" },
  { id: "text", label: "Text note", points: 1, hint: "Click where the note goes" },
];

export type Point = { time: number; price: number };
export type Drawing = { id: string; type: Exclude<Tool, "cursor">; points: Point[]; color: string; text?: string };

/** Read-only shapes drawn under the drawings (the Working Strategy's day): segments between two times. */
export type Segment = { from: number; to: number; price: number; to_price?: number; color: string; dash?: boolean; width?: number; label?: string };
export type Band = { from: number; to: number; top: number; bottom: number; color: string };
/**
 * The strategy's levels, drawn like the Strategy page: only the day's own levels (the starting line and
 * the steps around it), from the session's first candle to the chart's right edge, each with its
 * ±`band` range (dashed edges) and, when `labels` is on, its labels (+50, −100, START, +15 / −15).
 */
export type GridOverlay = {
  from: number;
  /** last time the grid covers (the session's end); Infinity = to the right edge */
  to: number;
  anchor: number;
  step: number;
  band: number;
  startLabel: string;
  /** the day's levels (prices); the grid draws only these */
  levels: number[];
  showBands: boolean;
  labels: boolean;
  colors: { level: string; anchor: string; zone: string; edge: string; text: string };
};
/** A trade drawn the way the Strategy replay page draws it. */
export type OverlayTrade = {
  n: number;
  side: "up" | "down";
  entry_time: number;
  entry_price: number;
  level: number;
  exit_time: number | null;
  exit_price: number | null;
  take_profit: number;
  stop: number;
  outcome: "target" | "stop" | "eod" | null;
  points: number | null;
  tag: string;
  scalp: boolean;
};
/** A pending order from the Advisor: buy / sell on a close past `trigger`, with its target and stop. */
export type OrderLine = { side: "up" | "down"; from: number; trigger: number; target: number; stop: number; rr: number };
export type TradeColors = { up: string; down: string; eod: string; fg: string; panel: string; scalp: string; muted: string };
export type Overlay = {
  segments: Segment[];
  bands: Band[];
  grid?: GridOverlay | null;
  trades?: OverlayTrade[];
  orders?: OrderLine[];
  selected?: number | null;
  colors?: TradeColors;
  /** order and trade labels (pills); off draws just the lines */
  labels?: boolean;
};

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];
const FIB_COLORS = ["#787b86", "#f23645", "#ff9800", "#4caf50", "#089981", "#00bcd4", "#787b86", "#2962ff"];

const FONT = "11px ui-sans-serif, system-ui, sans-serif";
const fmt = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type XY = { x: number; y: number };

/** distance from p to the segment a-b */
function segDist(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The line through a and b, cut to the pane: from a onwards (ray) or both ways (extended). */
function extend(a: XY, b: XY, w: number, h: number, both: boolean): [XY, XY] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return [a, b];
  const big = (w + h) * 4 / Math.hypot(dx, dy);
  const far = { x: a.x + dx * big, y: a.y + dy * big };
  const back = both ? { x: a.x - dx * big, y: a.y - dy * big } : a;
  return [back, far];
}

/**
 * The user's drawings on the price pane. Points are stored as (time, price), so a drawing stays put
 * across timeframes; times between or beyond candles are placed by interpolating the bar spacing.
 */
export class DrawingLayer implements ISeriesPrimitive<Time> {
  private p: SeriesAttachedParameter<Time> | null = null;
  private readonly view: IPrimitivePaneView;
  drawings: Drawing[] = [];
  draft: Drawing | null = null;
  selected: string | null = null;
  hover: string | null = null;
  times: number[] = [];
  overlay: Overlay = { segments: [], bands: [] };
  /** Bar Replay: the candle the replay would start at (a dashed line under the cursor while picking) */
  cutLine: number | null = null;

  constructor(private colors: { fg: string; panel: string; up: string; down: string; muted: string }) {
    const r: IPrimitivePaneRenderer = { draw: (t) => this.draw(t) };
    this.view = { zOrder: () => "top", renderer: () => r };
  }

  attached(p: SeriesAttachedParameter<Time>) {
    this.p = p;
  }
  detached() {
    this.p = null;
  }
  paneViews() {
    return [this.view];
  }
  update() {
    this.p?.requestUpdate();
  }
  setColors(c: DrawingLayer["colors"]) {
    this.colors = c;
    this.update();
  }

  private get chart(): IChartApi | null {
    return (this.p?.chart as IChartApi | undefined) ?? null;
  }
  private get series(): ISeriesApi<SeriesType, Time> | null {
    return this.p?.series ?? null;
  }

  /** bar time -> logical index (fractional between bars, extrapolated beyond them) */
  logicalOf(t: number): number {
    const ts = this.times;
    const n = ts.length;
    if (n === 0) return 0;
    if (n === 1) return 0;
    const step = (ts[n - 1] - ts[0]) / (n - 1) || 60;
    if (t <= ts[0]) return (t - ts[0]) / Math.max(ts[1] - ts[0], 1) || (t - ts[0]) / step;
    if (t >= ts[n - 1]) return n - 1 + (t - ts[n - 1]) / Math.max(ts[n - 1] - ts[n - 2], 1);
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] <= t) lo = mid;
      else hi = mid;
    }
    return lo + (t - ts[lo]) / (ts[hi] - ts[lo]);
  }

  /**
   * logical index -> x. The chart only maps whole bar indexes, so a time inside a bar (a 1-minute exit on
   * a 5-minute chart) is placed between its two neighbours.
   */
  xAt(logical: number): number | null {
    const ts = this.chart?.timeScale();
    if (!ts || !Number.isFinite(logical)) return null;
    const lo = Math.floor(logical);
    const a = ts.logicalToCoordinate(lo as Logical);
    if (a === null) return null;
    const f = logical - lo;
    if (f === 0) return a;
    const b = ts.logicalToCoordinate((lo + 1) as Logical);
    return b === null ? a : a + (b - a) * f;
  }

  /** logical index -> bar time (snapped to a bar inside the data) */
  timeOf(logical: number): number {
    const ts = this.times;
    const n = ts.length;
    if (n === 0) return 0;
    const i = Math.round(logical);
    if (i >= 0 && i < n) return ts[i];
    const step = n > 1 ? ts[n - 1] - ts[n - 2] : 60;
    if (i >= n) return ts[n - 1] + (i - (n - 1)) * step;
    const first = n > 1 ? ts[1] - ts[0] : 60;
    return ts[0] + i * first;
  }

  toXY(pt: Point): XY | null {
    const ch = this.chart;
    const s = this.series;
    if (!ch || !s) return null;
    const x = this.xAt(this.logicalOf(pt.time));
    const y = s.priceToCoordinate(pt.price);
    if (x === null || y === null) return null;
    return { x, y };
  }

  fromXY(x: number, y: number): Point | null {
    const ch = this.chart;
    const s = this.series;
    if (!ch || !s) return null;
    const logical = ch.timeScale().coordinateToLogical(x);
    const price = s.coordinateToPrice(y);
    if (logical === null || price === null) return null;
    return { time: this.timeOf(logical), price };
  }

  /** The drawing under (x, y) and which of its points, if any, is being grabbed. */
  hit(x: number, y: number): { id: string; point: number | null } | null {
    const p = { x, y };
    for (let k = this.drawings.length - 1; k >= 0; k--) {
      const d = this.drawings[k];
      const xy = d.points.map((pt) => this.toXY(pt));
      if (xy.some((v) => v === null)) continue;
      const pts = xy as XY[];
      for (let i = 0; i < pts.length; i++) if (Math.hypot(pts[i].x - x, pts[i].y - y) < 7) return { id: d.id, point: i };
      if (this.near(d, pts, p)) return { id: d.id, point: null };
    }
    return null;
  }

  private near(d: Drawing, pts: XY[], p: XY): boolean {
    const w = 1e5;
    const [a, b] = pts;
    switch (d.type) {
      case "hline":
        return Math.abs(p.y - a.y) < 5;
      case "hray":
        return Math.abs(p.y - a.y) < 5 && p.x >= a.x - 5;
      case "vline":
        return Math.abs(p.x - a.x) < 5;
      case "text":
        return p.x >= a.x - 4 && p.x <= a.x + 160 && p.y >= a.y - 16 && p.y <= a.y + 4;
      case "trend":
      case "measure":
        return segDist(p, a, b) < 5;
      case "ray":
      case "extended": {
        const [s, e] = extend(a, b, w, w, d.type === "extended");
        return segDist(p, s, e) < 5;
      }
      default: {
        // boxes: rect, fib, long, short
        const l = Math.min(a.x, b.x);
        const r = Math.max(a.x, b.x);
        const box = this.boxY(d, pts);
        return p.x >= l - 4 && p.x <= r + 4 && p.y >= box.top - 4 && p.y <= box.bottom + 4;
      }
    }
  }

  private boxY(d: Drawing, pts: XY[]) {
    const [a, b] = pts;
    if (d.type === "long" || d.type === "short") {
      const stopY = a.y - (b.y - a.y);
      return { top: Math.min(a.y, b.y, stopY), bottom: Math.max(a.y, b.y, stopY) };
    }
    return { top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
  }

  private draw(target: CanvasRenderingTarget2D) {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      this.drawGrid(ctx, mediaSize.width);
      this.drawOverlay(ctx, mediaSize.width);
      this.drawOrders(ctx, mediaSize.width);
      this.drawTrades(ctx, mediaSize.width);
      this.drawCut(ctx, mediaSize.height);
      const all = this.draft ? [...this.drawings, this.draft] : this.drawings;
      for (const d of all) {
        const xy = d.points.map((pt) => this.toXY(pt));
        if (xy.some((v) => v === null)) continue;
        this.drawOne(ctx, d, xy as XY[], mediaSize.width, mediaSize.height);
      }
    });
  }

  private drawCut(ctx: CanvasRenderingContext2D, h: number) {
    const ch = this.chart;
    if (this.cutLine === null || !ch) return;
    const x = this.xAt(this.logicalOf(this.cutLine));
    if (x === null) return;
    ctx.save();
    ctx.strokeStyle = "#2962ff";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = "#2962ff";
    ctx.fillRect(x, 0, 4000, h);
    ctx.restore();
    this.label(ctx, "✂ Replay from here", x + 6, 16, "#2962ff");
  }

  private drawGrid(ctx: CanvasRenderingContext2D, w: number) {
    const g = this.overlay.grid;
    const ch = this.chart;
    const s = this.series;
    if (!g || !ch || !s || g.step <= 0 || !g.levels.length) return;
    const x0 = this.xAt(this.logicalOf(g.from));
    const left = Math.max(0, x0 ?? 0);
    const xe = Number.isFinite(g.to) ? this.xAt(this.logicalOf(g.to)) : null;
    const right = xe === null ? w : Math.min(w, Math.max(left, xe));
    if (right <= left) return;
    const line = (y: number) => {
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
    };
    ctx.save();
    for (const p of g.levels) {
      const k = Math.round((p - g.anchor) / g.step);
      const y = s.priceToCoordinate(p);
      if (y === null) continue;
      if (g.showBands && g.band > 0) {
        const yHi = s.priceToCoordinate(p + g.band);
        const yLo = s.priceToCoordinate(p - g.band);
        if (yHi !== null && yLo !== null) {
          ctx.fillStyle = k === 0 ? "rgba(255,152,0,0.10)" : g.colors.zone;
          ctx.fillRect(left, yHi, right - left, yLo - yHi);
          ctx.strokeStyle = g.colors.edge;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 4]);
          line(yHi);
          line(yLo);
          if (g.labels) {
            // the range's edges, like the Strategy page: +15 above the top edge, −15 under the bottom one
            ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
            ctx.fillStyle = g.colors.edge;
            ctx.textAlign = "right";
            ctx.textBaseline = "bottom";
            ctx.fillText(`+${g.band}`, right - 6, yHi - 2);
            ctx.textBaseline = "top";
            ctx.fillText(`−${g.band}`, right - 6, yLo + 2);
          }
        }
      }
      ctx.setLineDash(k === 0 ? [] : [6, 4]);
      ctx.strokeStyle = k === 0 ? g.colors.anchor : g.colors.level;
      ctx.lineWidth = k === 0 ? 2 : 1;
      line(y);
      ctx.setLineDash([]);
      if (!g.labels) continue;
      const text = k === 0 ? `START ${fmt(p)}${g.startLabel ? ` · ${g.startLabel}` : ""}` : `${k > 0 ? "+" : "−"}${Math.abs(k) * g.step}  ${fmt(p)}`;
      ctx.font = k === 0 ? "600 11px ui-monospace, SFMono-Regular, Menlo, monospace" : "11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillStyle = k === 0 ? g.colors.anchor : g.colors.text;
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(text, left + 4, y - 3);
    }
    ctx.restore();
  }

  private drawOverlay(ctx: CanvasRenderingContext2D, w: number) {
    const ch = this.chart;
    const s = this.series;
    if (!ch || !s) return;
    const x = (t: number) => (Number.isFinite(t) ? this.xAt(this.logicalOf(t)) : w);
    for (const b of this.overlay.bands) {
      const x0 = x(b.from);
      const x1 = x(b.to);
      const y0 = s.priceToCoordinate(b.top);
      const y1 = s.priceToCoordinate(b.bottom);
      if (x0 === null || x1 === null || y0 === null || y1 === null) continue;
      ctx.fillStyle = b.color;
      ctx.fillRect(x0, Math.min(y0, y1), x1 - x0, Math.abs(y1 - y0));
    }
    for (const g of this.overlay.segments) {
      const x0 = x(g.from);
      const x1 = x(g.to);
      const y0 = s.priceToCoordinate(g.price);
      const y1 = s.priceToCoordinate(g.to_price ?? g.price);
      if (x0 === null || x1 === null || y0 === null || y1 === null) continue;
      ctx.save();
      ctx.strokeStyle = g.color;
      ctx.lineWidth = g.width ?? 1;
      ctx.setLineDash(g.dash ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.restore();
      if (g.label) {
        ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillStyle = g.color;
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        ctx.fillText(g.label, x0 + 3, y0 - 2);
      }
    }
  }

  private xOf(t: number, w: number): number | null {
    const ch = this.chart;
    if (!ch) return null;
    return Number.isFinite(t) ? this.xAt(this.logicalOf(t)) : w;
  }

  private drawOrders(ctx: CanvasRenderingContext2D, w: number) {
    const { orders, colors: c } = this.overlay;
    const s = this.series;
    if (!orders?.length || !c || !s) return;
    for (const o of orders) {
      const x0 = this.xOf(o.from, w);
      const yt = s.priceToCoordinate(o.trigger);
      const yp = s.priceToCoordinate(o.target);
      const ys = s.priceToCoordinate(o.stop);
      if (x0 === null || yt === null || yp === null || ys === null) continue;
      const col = o.side === "up" ? c.up : c.down;
      const left = Math.max(0, x0 + 6);
      ctx.save();
      // the reward zone between trigger and target, the risk zone between trigger and stop
      ctx.globalAlpha = 0.07;
      ctx.fillStyle = c.up;
      ctx.fillRect(left, Math.min(yt, yp), w - left, Math.abs(yp - yt));
      ctx.fillStyle = c.down;
      ctx.fillRect(left, Math.min(yt, ys), w - left, Math.abs(ys - yt));
      ctx.globalAlpha = 1;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(left, yt);
      ctx.lineTo(w, yt);
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = c.up;
      ctx.beginPath();
      ctx.moveTo(left, yp);
      ctx.lineTo(w, yp);
      ctx.stroke();
      ctx.strokeStyle = c.down;
      ctx.beginPath();
      ctx.moveTo(left, ys);
      ctx.lineTo(w, ys);
      ctx.stroke();
      ctx.restore();
      if (this.overlay.labels !== false)
        this.label(ctx, `${o.side === "up" ? "BUY ≥" : "SELL ≤"} ${fmt(o.trigger)} · TP ${fmt(o.target)} · SL ${fmt(o.stop)} · R:R ${o.rr.toFixed(1)}`, left + 4, yt + (o.side === "up" ? -10 : 10), col);
    }
  }

  private drawTrades(ctx: CanvasRenderingContext2D, w: number) {
    const { trades, colors: c, selected } = this.overlay;
    const s = this.series;
    if (!trades?.length || !c || !s) return;
    const y = (p: number) => s.priceToCoordinate(p);
    for (const t of trades) {
      const xe = this.xOf(t.entry_time, w);
      const ye = y(t.entry_price);
      const yl = y(t.level);
      const yt = y(t.take_profit);
      if (xe === null || ye === null || yl === null || yt === null) continue;
      const open = t.exit_time === null;
      const col = t.scalp ? c.scalp : open ? (t.side === "up" ? c.up : c.down) : t.outcome === "target" ? c.up : t.outcome === "eod" ? c.eod : c.down;
      const dim = selected !== null && selected !== undefined && selected !== t.n ? 0.25 : 1;
      const isSel = selected === t.n;
      ctx.save();
      ctx.globalAlpha = dim;
      if (open) {
        // a running trade: its take-profit and stop run to the right edge
        const ys = y(t.stop);
        ctx.strokeStyle = c.up;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(xe, yt);
        ctx.lineTo(w, yt);
        ctx.stroke();
        if (ys !== null) {
          ctx.strokeStyle = c.down;
          ctx.beginPath();
          ctx.moveTo(xe, ys);
          ctx.lineTo(w, ys);
          ctx.stroke();
          if (this.overlay.labels !== false) this.label(ctx, `SL ${fmt(t.stop)}`, w - 4, ys, c.down, "#fff", "right");
        }
        if (this.overlay.labels !== false) this.label(ctx, `TP ${fmt(t.take_profit)}`, w - 4, yt, c.up, "#fff", "right");
        ctx.setLineDash([]);
      } else {
        const xx = this.xOf(t.exit_time!, w);
        const yx = y(t.exit_price!);
        if (xx !== null && yx !== null) {
          // the take-profit it aimed for, then entry -> exit, then the exit ring
          ctx.strokeStyle = col;
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(xe, yt);
          ctx.lineTo(Math.max(xx, xe + 6), yt);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.lineWidth = isSel ? 2.5 : 1.5;
          ctx.beginPath();
          ctx.moveTo(xe, ye);
          ctx.lineTo(xx, yx);
          ctx.stroke();
          ctx.fillStyle = c.panel;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(xx, yx, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          if (t.points !== null && this.overlay.labels !== false)
            this.label(ctx, `${t.points >= 0 ? "+" : "−"}${fmt(Math.abs(t.points))}`, xx + 6, yx + (t.side === "up" ? -12 : 12), col);
        }
      }
      // the measured move from the broken level to the trigger close
      if (!t.scalp) {
        ctx.strokeStyle = c.fg;
        ctx.globalAlpha = dim * 0.75;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(xe, yl);
        ctx.lineTo(xe, ye);
        const dir = ye > yl ? 1 : -1;
        ctx.moveTo(xe - 3.5, ye - dir * 5);
        ctx.lineTo(xe, ye);
        ctx.lineTo(xe + 3.5, ye - dir * 5);
        ctx.stroke();
        ctx.globalAlpha = dim;
      }
      ctx.fillStyle = col;
      ctx.strokeStyle = c.panel;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(xe, ye, isSel ? 7 : 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const off = t.side === "up" ? 1 : -1;
      if (this.overlay.labels !== false) this.label(ctx, `#${t.n} ${t.side === "up" ? "BUY" : "SELL"} ${t.tag}`, xe, ye + off * 20, col, "#fff", "center");
      ctx.restore();
    }
  }

  private label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bg: string, fg = "#fff", align: CanvasTextAlign = "left") {
    ctx.font = FONT;
    const lines = text.split("\n");
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 10;
    const h = lines.length * 14 + 4;
    const left = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(left, y - h / 2, w, h, 3);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    lines.forEach((l, i) => ctx.fillText(l, left + 5, y - h / 2 + 9 + i * 14));
  }

  private drawOne(ctx: CanvasRenderingContext2D, d: Drawing, pts: XY[], w: number, h: number) {
    const sel = d.id === this.selected || d.id === this.hover || d === this.draft;
    ctx.save();
    ctx.strokeStyle = d.color;
    ctx.fillStyle = d.color;
    ctx.lineWidth = d.id === this.selected ? 2 : 1.5;
    ctx.setLineDash([]);
    const [a, b] = pts;
    const line = (p: XY, q: XY) => {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    };
    switch (d.type) {
      case "trend":
        line(a, b);
        break;
      case "ray":
      case "extended": {
        const [s, e] = extend(a, b, w, h, d.type === "extended");
        line(s, e);
        break;
      }
      case "hline":
        line({ x: 0, y: a.y }, { x: w, y: a.y });
        this.label(ctx, fmt(d.points[0].price), w - 4, a.y, d.color, "#fff", "right");
        break;
      case "hray":
        line(a, { x: w, y: a.y });
        this.label(ctx, fmt(d.points[0].price), w - 4, a.y, d.color, "#fff", "right");
        break;
      case "vline":
        line({ x: a.x, y: 0 }, { x: a.x, y: h });
        break;
      case "rect": {
        ctx.globalAlpha = 0.15;
        ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        ctx.globalAlpha = 1;
        ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        break;
      }
      case "fib": {
        const p0 = d.points[0].price;
        const p1 = d.points[1].price;
        const l = Math.min(a.x, b.x);
        const r = Math.max(a.x, b.x, l + 40);
        ctx.setLineDash([4, 3]);
        ctx.globalAlpha = 0.6;
        line(a, b);
        ctx.setLineDash([]);
        FIB_LEVELS.forEach((lv, i) => {
          const price = p1 + (p0 - p1) * lv;
          const y = this.series?.priceToCoordinate(price);
          if (y == null) return;
          const next = FIB_LEVELS[i + 1];
          if (next !== undefined) {
            const y2 = this.series?.priceToCoordinate(p1 + (p0 - p1) * next);
            if (y2 != null) {
              ctx.globalAlpha = 0.08;
              ctx.fillStyle = FIB_COLORS[i];
              ctx.fillRect(l, Math.min(y, y2), r - l, Math.abs(y2 - y));
            }
          }
          ctx.globalAlpha = 1;
          ctx.strokeStyle = FIB_COLORS[i];
          ctx.lineWidth = 1;
          line({ x: l, y }, { x: r, y });
          ctx.font = FONT;
          ctx.fillStyle = FIB_COLORS[i];
          ctx.textAlign = "right";
          ctx.textBaseline = "bottom";
          ctx.fillText(`${(lv * 100).toFixed(1)}%  ${fmt(price)}`, r, y - 2);
        });
        break;
      }
      case "measure": {
        const [p0, p1] = d.points;
        const diff = p1.price - p0.price;
        const up = diff >= 0;
        const color = up ? this.colors.up : this.colors.down;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.15;
        ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        ctx.globalAlpha = 1;
        ctx.strokeStyle = color;
        line(a, b);
        const bars = Math.round(this.logicalOf(p1.time) - this.logicalOf(p0.time));
        const pct = (diff / p0.price) * 100;
        const mins = Math.round((p1.time - p0.time) / 60);
        const span = Math.abs(mins) >= 1440 ? `${Math.round(Math.abs(mins) / 1440)}d` : `${Math.abs(mins)}m`;
        this.label(
          ctx,
          `${up ? "+" : "−"}${fmt(Math.abs(diff))} (${up ? "+" : "−"}${Math.abs(pct).toFixed(2)}%)\n${bars} bars, ${span}`,
          (a.x + b.x) / 2,
          b.y + (up ? -22 : 22),
          color,
          "#fff",
          "center",
        );
        break;
      }
      case "long":
      case "short": {
        const entry = d.points[0].price;
        const target = d.points[1].price;
        const stop = entry - (target - entry);
        const ys = this.series?.priceToCoordinate(stop);
        if (ys == null) break;
        const l = Math.min(a.x, b.x);
        const r = Math.max(a.x, b.x, l + 60);
        ctx.globalAlpha = 0.2;
        ctx.fillStyle = this.colors.up;
        ctx.fillRect(l, Math.min(a.y, b.y), r - l, Math.abs(b.y - a.y));
        ctx.fillStyle = this.colors.down;
        ctx.fillRect(l, Math.min(a.y, ys), r - l, Math.abs(ys - a.y));
        ctx.globalAlpha = 1;
        ctx.strokeStyle = this.colors.fg;
        ctx.lineWidth = 1;
        line({ x: l, y: a.y }, { x: r, y: a.y });
        const reward = Math.abs(target - entry);
        const good = (d.type === "long") === target > entry;
        this.label(ctx, `Target ${fmt(target)}  ${good ? "+" : "−"}${fmt(reward)} pts`, l + 2, b.y + (b.y < a.y ? -10 : 10), this.colors.up);
        this.label(ctx, `Stop ${fmt(stop)}  ${good ? "−" : "+"}${fmt(reward)} pts`, l + 2, ys + (ys > a.y ? 10 : -10), this.colors.down);
        this.label(ctx, `${d.type === "long" ? "Long" : "Short"} ${fmt(entry)} · 1 : 1`, l + 2, a.y, this.colors.muted);
        break;
      }
      case "text":
        this.label(ctx, d.text || "Note", a.x, a.y - 6, d.color);
        break;
    }
    if (sel) {
      ctx.fillStyle = this.colors.panel;
      ctx.strokeStyle = d.color;
      ctx.lineWidth = 1.5;
      for (const p of pts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
