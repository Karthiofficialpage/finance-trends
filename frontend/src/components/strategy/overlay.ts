import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";
import type { OpenTrade } from "@/lib/replay";
import type { Gap } from "@/lib/trend-core/fvg";
import type { LevelBreakTrade, ScalpDay, ScalpTrade, Skip, Trade, Zone } from "@/lib/types";

type CanvasRenderingTarget2D = Parameters<IPrimitivePaneRenderer["draw"]>[0];

export type Palette = {
  fg: string;
  muted: string;
  panel: string;
  line: string;
  level: string;
  anchor: string;
  zone: string;
  zoneEdge: string;
  up: string;
  down: string;
  eod: string;
  scalp: string;
  /** Level Break's trades (falls back to the scalp color) */
  lb?: string;
};

export type Layers = {
  zones: boolean;
  paths: boolean;
  labels: boolean;
  skips: boolean;
  sr: boolean;
  fvg: boolean;
  scalp: boolean;
  /** Level Break's trades (on unless set false) */
  lb?: boolean;
};

/** A trade with a take-profit and an optional stop: the scalp's and Level Break's, drawn the same way. */
type BracketTrade = Pick<ScalpTrade, "side" | "entry_time" | "entry_price" | "take_profit" | "exit_time" | "exit_price" | "outcome" | "points"> & {
  stop: number | null;
};

export type OverlayState = {
  anchor: number | null;
  anchorSource: string | null;
  levels: number[];
  /** points between levels, for the level labels (50 unless given) */
  grid?: number;
  trigger: number;
  trades: Trade[];
  skips: Skip[];
  zones: Zone[];
  /** E5: fair value gaps of the day (drawn when layers.fvg is on) */
  gaps: Gap[];
  selectedSkip: number | null;
  /** replay: a trade still running at the last closed candle */
  open?: OpenTrade | null;
  openTimes: [number, number] | null;
  selected: number | null;
  /** the separate scalp strategy: its opening range and trades (drawn when layers.scalp is on) */
  scalp: ScalpDay | null;
  /** replay: a scalp still running at the last closed candle */
  scalpOpen?: ScalpTrade | null;
  selectedScalp: number | null;
  /** Level Break's trades (replay page, when it is on) */
  lb?: LevelBreakTrade[] | null;
  /** replay: a Level Break trade still running at the last closed candle */
  lbOpen?: LevelBreakTrade | null;
  selectedLb?: number | null;
  layers: Layers;
  colors: Palette;
};

const FONT = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
const SMALL = "10px ui-monospace, SFMono-Regular, Menlo, monospace";

/** Longest box, in candles, for a fair value gap no entry used. */
const GAP_SPAN = 12;

const fmt = (n: number) =>
  n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Rect = { l: number; t: number; r: number; b: number };
const hits = (a: Rect, b: Rect) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

/**
 * Draws a label pill near (x, y0), stepping further out in `dir` until it no longer overlaps an
 * already placed label. A thin leader ties a displaced label back to its dot.
 */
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

/**
 * Draws the strategy on top of the candles:
 *  - background: ±15 trigger zones around every 50-pt level, the level lines, the opening-candle band,
 *    fair value gap boxes (E5)
 *  - foreground: per trade, the measured move past the level, the entry dot, and the path to the exit
 */
export class StrategyOverlay implements ISeriesPrimitive<Time> {
  private p: SeriesAttachedParameter<Time> | null = null;
  private readonly back: IPrimitivePaneView;
  private readonly front: IPrimitivePaneView;

  constructor(private s: OverlayState) {
    const backR: IPrimitivePaneRenderer = { draw: (t) => this.drawBack(t) };
    const frontR: IPrimitivePaneRenderer = { draw: (t) => this.drawFront(t) };
    this.back = { zOrder: () => "bottom", renderer: () => backR };
    this.front = { zOrder: () => "top", renderer: () => frontR };
  }

  attached(p: SeriesAttachedParameter<Time>) {
    this.p = p;
  }

  detached() {
    this.p = null;
  }

  update(s: Partial<OverlayState>) {
    this.s = { ...this.s, ...s };
    this.p?.requestUpdate();
  }

  paneViews() {
    return [this.back, this.front];
  }

  private x(t: number) {
    return this.p?.chart.timeScale().timeToCoordinate(t as Time) ?? null;
  }

  private y(price: number) {
    return this.p?.series.priceToCoordinate(price) ?? null;
  }

  private drawBack(target: CanvasRenderingTarget2D) {
    const { levels, trigger, anchor, anchorSource, openTimes, layers, gaps, colors: c } = this.s;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const W = mediaSize.width;

      if (layers.fvg) this.drawGaps(ctx, gaps, W);
      if (layers.scalp && this.s.scalp) this.drawScalpRange(ctx, this.s.scalp, W, mediaSize.height);

      if (openTimes) {
        const [a, b] = openTimes.map((t) => this.x(t));
        if (a !== null && b !== null && a !== undefined && b !== undefined) {
          const half = Math.max((b - a) / 2, 3);
          ctx.fillStyle = c.anchor;
          ctx.globalAlpha = 0.1;
          ctx.fillRect(a - half, 0, b - a + 2 * half, mediaSize.height);
          ctx.globalAlpha = 1;
        }
      }

      for (const L of levels) {
        const y = this.y(L);
        if (y === null) continue;
        const yHi = this.y(L + trigger);
        const yLo = this.y(L - trigger);

        if (layers.zones && yHi !== null && yLo !== null) {
          ctx.fillStyle = c.zone;
          ctx.fillRect(0, yHi, W, yLo - yHi);
          ctx.strokeStyle = c.zoneEdge;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 4]);
          for (const yy of [yHi, yLo]) {
            ctx.beginPath();
            ctx.moveTo(0, Math.round(yy) + 0.5);
            ctx.lineTo(W, Math.round(yy) + 0.5);
            ctx.stroke();
          }
          ctx.setLineDash([]);
          if (layers.labels) {
            ctx.font = SMALL;
            ctx.fillStyle = c.zoneEdge;
            ctx.textAlign = "right";
            ctx.textBaseline = "bottom";
            ctx.fillText(`+${trigger}`, W - 6, yHi - 2);
            ctx.textBaseline = "top";
            ctx.fillText(`−${trigger}`, W - 6, yLo + 2);
          }
        }

        const isAnchor = anchor !== null && Math.abs(L - anchor) < 1e-6;
        ctx.strokeStyle = isAnchor ? c.anchor : c.level;
        ctx.lineWidth = isAnchor ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(W, Math.round(y) + 0.5);
        ctx.stroke();

        if (layers.labels && anchor !== null) {
          const g = this.s.grid ?? 50;
          const k = Math.round((L - anchor) / g);
          const text = isAnchor ? `START ${fmt(L)} · ${anchorSource ?? ""}` : `${k > 0 ? "+" : "−"}${Math.abs(k) * g}`;
          ctx.font = isAnchor ? `600 ${FONT}` : FONT;
          ctx.fillStyle = isAnchor ? c.anchor : c.level;
          ctx.textAlign = "left";
          ctx.textBaseline = "bottom";
          ctx.fillText(text, 8, y - 3);
        }
      }
    });
  }

  /**
   * E5: a box per gap from its 1st candle. The gap an E5 entry used runs to the candle that fills it
   * (or the day's last candle); the others are at most GAP_SPAN candles long.
   */
  private drawGaps(ctx: CanvasRenderingContext2D, gaps: Gap[], W: number) {
    const { colors: c, layers } = this.s;
    const step = this.barSpacing();
    for (const g of gaps) {
      const x0 = this.x(g.start);
      // the gap an E5 entry used runs until it is filled; the others stay short to keep the chart readable
      const x1 = this.x(g.used ? g.end : Math.min(g.end, g.start + GAP_SPAN * 60));
      const yT = this.y(g.top);
      const yB = this.y(g.bottom);
      if (x0 === null || x1 === null || yT === null || yB === null) continue;
      const l = x0 - step / 2;
      const r = Math.min(W, x1 + step / 2);
      const col = g.side === "up" ? c.up : c.down;
      ctx.fillStyle = col;
      ctx.globalAlpha = g.used ? 0.3 : g.filled ? 0.07 : 0.14;
      ctx.fillRect(l, yT, r - l, yB - yT);
      ctx.globalAlpha = g.used ? 1 : 0.45;
      ctx.strokeStyle = col;
      ctx.lineWidth = g.used ? 1.5 : 1;
      ctx.setLineDash(g.used ? [] : [3, 3]);
      ctx.strokeRect(Math.round(l) + 0.5, Math.round(yT) + 0.5, Math.round(r - l), Math.round(yB - yT));
      ctx.setLineDash([]);
      if (layers.labels && (g.used || r - l > 40)) {
        ctx.globalAlpha = g.used ? 1 : 0.7;
        ctx.font = g.used ? `600 ${SMALL}` : SMALL;
        ctx.fillStyle = col;
        ctx.textAlign = "left";
        ctx.textBaseline = g.side === "up" ? "top" : "bottom";
        const text = `FVG ${g.side === "up" ? "▲" : "▼"}${g.used ? " E5" : ""}`;
        ctx.fillText(text, l + 3, g.side === "up" ? yB + 2 : yT - 2);
      }
      ctx.globalAlpha = 1;
    }
  }

  /** Width of one candle in pixels (for box edges). */
  private barSpacing() {
    return this.p?.chart.timeScale().options().barSpacing ?? 6;
  }

  private drawFront(target: CanvasRenderingTarget2D) {
    const { trades, zones, selected, selectedSkip, layers, colors: c } = this.s;
    const tone = { target: c.up, failed: c.down, eod: c.eod } as const;

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const placed: Rect[] = [];
      if (this.s.open && layers.paths) this.drawOpen(ctx, this.s.open, mediaSize.width, placed);
      trades.forEach((t, i) => {
        const xE = this.x(t.entry_time);
        const xX = this.x(t.exit_time);
        const yL = this.y(t.level);
        const yE = this.y(t.entry_price);
        const yX = this.y(t.exit_price);
        const yT = this.y(t.take_profit ?? t.target); // X5: where a win actually fills
        if ([xE, xX, yL, yE, yX, yT].some((v) => v === null || v === undefined)) return;
        const [xe, xx, yl, ye, yx, yt] = [xE, xX, yL, yE, yX, yT] as number[];

        const col = tone[t.outcome];
        const isSel = selected === i;
        ctx.globalAlpha = selected === null || isSel ? 1 : 0.22;

        if (layers.paths) {
          // take-profit the trade was aiming for (the target when X5 is off)
          ctx.strokeStyle = col;
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(xe, yt);
          ctx.lineTo(Math.max(xx, xe + 6), yt);
          ctx.stroke();
          ctx.setLineDash([]);
          // entry -> exit
          ctx.lineWidth = isSel ? 2.5 : 1.5;
          ctx.beginPath();
          ctx.moveTo(xe, ye);
          ctx.lineTo(xx, yx);
          ctx.stroke();
          // exit mark
          ctx.fillStyle = c.panel;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(xx, yx, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // measured move from the broken level to the trigger close (the "15 points")
        ctx.strokeStyle = c.fg;
        ctx.globalAlpha *= 0.75;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(xe, yl);
        ctx.lineTo(xe, ye);
        const dir = ye > yl ? 1 : -1;
        ctx.moveTo(xe - 3.5, ye - dir * 5);
        ctx.lineTo(xe, ye);
        ctx.lineTo(xe + 3.5, ye - dir * 5);
        ctx.stroke();
        ctx.globalAlpha = selected === null || isSel ? 1 : 0.22;

        // entry dot
        ctx.fillStyle = col;
        ctx.strokeStyle = c.panel;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(xe, ye, isSel ? 7 : 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (layers.labels) {
          const off = t.side === "up" ? -1 : 1; // label beyond the dot, away from the level
          const sign = t.side === "up" ? "+" : "−";
          const tag = t.rule !== "E1" ? t.rule : `${sign}${t.trigger_distance.toFixed(2)}`; // R4 bets: no trigger distance
          pill(ctx, placed, `#${i + 1} ${tag}`, xe, ye, off, c.fg, c.panel, col);
        }
        ctx.globalAlpha = 1;
      });

      if (layers.sr) {
        // R1-R5: a box from the zone's 1st occurrence to where it ended, numbered occurrences on
        // the candles' highs (resistance) or lows (support). The 3rd is drawn solid.
        const dim = selected === null && selectedSkip === null ? 1 : 0.35;
        for (const z of zones) {
          const x1 = this.x(z.start);
          const x2 = this.x(z.end);
          const yt = this.y(z.top);
          const yb = this.y(z.bottom);
          if ([x1, x2, yt, yb].some((v) => v === null || v === undefined)) continue;
          const [l, r, t, b] = [x1, x2, yt, yb] as number[];
          const res = z.kind === "resistance";
          const col = res ? c.down : c.up;
          ctx.globalAlpha = 0.1 * dim;
          ctx.fillStyle = col;
          ctx.fillRect(l, t, Math.max(r - l, 4), b - t);
          ctx.globalAlpha = 0.8 * dim;
          ctx.strokeStyle = col;
          ctx.lineWidth = 1;
          ctx.setLineDash(z.end_reason === "broken" ? [3, 3] : []);
          ctx.strokeRect(Math.round(l) + 0.5, Math.round(t) + 0.5, Math.max(r - l, 4), b - t);
          ctx.setLineDash([]);

          for (const o of z.occurrences) {
            const x = this.x(o.time);
            const y = this.y(o.price);
            if (x === null || x === undefined || y === null) continue;
            const third = o.n >= 3;
            const dir = res ? -1 : 1; // above the high / below the low
            const s = third ? 6 : 4.5;
            const cy = y + dir * (s + 4);
            ctx.globalAlpha = dim;
            ctx.beginPath();
            ctx.moveTo(x - s, cy + (dir * s) / 2);
            ctx.lineTo(x + s, cy + (dir * s) / 2);
            ctx.lineTo(x, cy - (dir * s) / 2);
            ctx.closePath();
            ctx.fillStyle = third ? col : c.panel;
            ctx.fill();
            ctx.strokeStyle = third ? col : c.muted;
            ctx.lineWidth = 1.25;
            ctx.stroke();
            ctx.font = third ? `600 ${SMALL}` : SMALL;
            ctx.fillStyle = third ? col : c.muted;
            ctx.textAlign = "center";
            ctx.textBaseline = res ? "bottom" : "top";
            ctx.fillText(third ? `${o.n} ${res ? "R" : "S"}` : String(o.n), x, cy + dir * (s / 2 + 2));
          }
          ctx.globalAlpha = 1;
        }
      }

      if (layers.skips) this.drawSkips(ctx, placed);
      if (layers.scalp) this.drawScalps(ctx, mediaSize.width, placed); // on top: a scalp can share a candle with a skip
      if (layers.lb !== false) this.drawLevelBreak(ctx, mediaSize.width, placed);
    });
  }

  /** Signals not taken: a hollow ring with a cross, and a dashed measured move. */
  private drawSkips(ctx: CanvasRenderingContext2D, placed: Rect[]) {
    const { skips, selected, selectedSkip, layers, colors: c } = this.s;
    {
      const anySel = selected !== null || selectedSkip !== null;
      skips.forEach((k, i) => {
        const x = this.x(k.time);
        const y = this.y(k.price);
        const yl = this.y(k.level);
        if (x === null || x === undefined || y === null || yl === null) return;
        const isSel = selectedSkip === i;
        ctx.globalAlpha = !anySel || isSel ? 1 : 0.22;

        // measured move, dashed: this one was not taken
        ctx.strokeStyle = c.muted;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(x, yl);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.setLineDash([]);

        // hollow ring with a cross
        const r = isSel ? 7 : 5.5;
        ctx.fillStyle = c.panel;
        ctx.strokeStyle = c.muted;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        const d = r * 0.55;
        ctx.beginPath();
        ctx.moveTo(x - d, y - d);
        ctx.lineTo(x + d, y + d);
        ctx.moveTo(x + d, y - d);
        ctx.lineTo(x - d, y + d);
        ctx.stroke();

        if (layers.labels) {
          const off = k.side === "up" ? -1 : 1;
          const sign = k.side === "up" ? "+" : "−";
          pill(ctx, placed, `${k.rule} ${sign}${k.trigger_distance.toFixed(2)}`, x, y, off, c.muted, c.panel, c.muted);
        }
        ctx.globalAlpha = 1;
      });
    }
  }

  /** SC1/SC2: the opening range (solid box over its candles, dashed lines after) and where breakouts start to trade. */
  private drawScalpRange(
    ctx: CanvasRenderingContext2D,
    s: ScalpDay,
    W: number,
    H: number,
  ) {
    const { colors: c, layers } = this.s;
    const x0 = this.x(s.range_start);
    const x1 = this.x(s.range_end);
    const yT = this.y(s.top);
    const yB = this.y(s.bottom);
    if (x0 === null || x1 === null || yT === null || yB === null) return;
    const half = this.barSpacing() / 2;
    ctx.fillStyle = c.scalp;
    ctx.globalAlpha = 0.08;
    ctx.fillRect(x0 - half, yT, x1 - x0 + 2 * half, yB - yT);
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = c.scalp;
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    for (const y of [yT, yB]) {
      ctx.beginPath();
      ctx.moveTo(x0 - half, Math.round(y) + 0.5);
      ctx.lineTo(W, Math.round(y) + 0.5);
      ctx.stroke();
    }
    const xf = this.x(s.trade_from);
    if (xf !== null) {
      ctx.globalAlpha = 0.45;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(Math.round(xf) + 0.5, 0);
      ctx.lineTo(Math.round(xf) + 0.5, H);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (layers.labels) {
      ctx.globalAlpha = 0.9;
      ctx.font = SMALL;
      ctx.fillStyle = c.scalp;
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(`SCALP RANGE HIGH ${fmt(s.top)}`, x1 + half + 4, yT - 2);
      ctx.textBaseline = "top";
      ctx.fillText(`LOW ${fmt(s.bottom)}`, x1 + half + 4, yB + 2);
      if (xf !== null) {
        ctx.textBaseline = "top";
        ctx.fillText("scalps from here", xf + 4, 4);
      }
    }
    ctx.globalAlpha = 1;
  }

  /** SC3: each scalp as a diamond at its entry, its take-profit and stop lines, and the path to the exit. */
  private drawScalps(ctx: CanvasRenderingContext2D, W: number, placed: Rect[]) {
    const { scalp, scalpOpen, selectedScalp, colors: c } = this.s;
    this.drawBrackets(ctx, W, placed, scalp?.trades ?? [], scalpOpen ?? null, selectedScalp, c.scalp, "S", "SCALP");
  }

  /** Level Break (B4, T1-T3): the same marks as a scalp, in its own color, labelled L1, L2, … */
  private drawLevelBreak(ctx: CanvasRenderingContext2D, W: number, placed: Rect[]) {
    const { lb, lbOpen, selectedLb, colors: c } = this.s;
    if (!lb && !lbOpen) return;
    this.drawBrackets(ctx, W, placed, lb ?? [], lbOpen ?? null, selectedLb ?? null, c.lb ?? c.scalp, "L", "LEVEL BREAK");
  }

  private drawBrackets(
    ctx: CanvasRenderingContext2D,
    W: number,
    placed: Rect[],
    trades: BracketTrade[],
    open: BracketTrade | null,
    selectedHere: number | null,
    color: string,
    prefix: string,
    name: string,
  ) {
    const { selected, selectedSkip, selectedScalp, selectedLb, layers, colors: c } = this.s;
    const anySel = selected !== null || selectedSkip !== null || selectedScalp !== null || (selectedLb ?? null) !== null;
    const diamond = (x: number, y: number, r: number, fill: string) => {
      ctx.fillStyle = fill;
      ctx.strokeStyle = c.panel;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    };
    const bracket = (t: BracketTrade, xe: number, xEnd: number) => {
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      for (const [p, col] of [
        [t.take_profit, c.up],
        [t.stop, c.down],
      ] as const) {
        if (p === null) continue;
        const y = this.y(p);
        if (y === null) continue;
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(xe, Math.round(y) + 0.5);
        ctx.lineTo(xEnd, Math.round(y) + 0.5);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    };

    trades.forEach((t, i) => {
      const xe = this.x(t.entry_time);
      const xx = this.x(t.exit_time);
      const ye = this.y(t.entry_price);
      const yx = this.y(t.exit_price);
      if (xe === null || xx === null || ye === null || yx === null) return;
      const isSel = selectedHere === i;
      ctx.globalAlpha = !anySel || isSel ? 1 : 0.22;
      const col =
        t.outcome === "target" ? c.up : t.outcome === "stop" ? c.down : c.eod;
      if (layers.paths) {
        bracket(t, xe, Math.max(xx, xe + 8));
        ctx.strokeStyle = color;
        ctx.lineWidth = isSel ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.moveTo(xe, ye);
        ctx.lineTo(xx, yx);
        ctx.stroke();
        ctx.fillStyle = c.panel;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(xx, yx, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      diamond(xe, ye, isSel ? 8 : 6.5, color);
      if (layers.labels) {
        const sign = t.points >= 0 ? "+" : "−";
        pill(
          ctx,
          placed,
          `${prefix}${i + 1} ${t.side === "up" ? "▲" : "▼"} ${sign}${Math.abs(t.points).toFixed(0)}`,
          xe,
          ye,
          t.side === "up" ? 1 : -1,
          c.fg,
          c.panel,
          color,
        );
      }
      ctx.globalAlpha = 1;
    });

    if (open && layers.paths) {
      const t = open;
      const xe = this.x(t.entry_time);
      const ye = this.y(t.entry_price);
      if (xe === null || ye === null) return;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      for (const [p, col, label] of [
        [t.take_profit, c.up, `${name} TP`],
        [t.stop, c.down, `${name} STOP`],
      ] as const) {
        if (p === null) continue;
        const y = this.y(p);
        if (y === null) continue;
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(xe, Math.round(y) + 0.5);
        ctx.lineTo(W, Math.round(y) + 0.5);
        ctx.stroke();
        if (layers.labels) {
          ctx.font = `600 ${FONT}`;
          ctx.fillStyle = col;
          ctx.textAlign = "right";
          ctx.textBaseline = "top";
          ctx.fillText(`${label} ${fmt(p)}`, W - 8, y + 3);
        }
      }
      ctx.setLineDash([]);
      diamond(xe, ye, 7, color);
      if (layers.labels) {
        pill(
          ctx,
          placed,
          `${t.side === "up" ? "▲" : "▼"} OPEN ${name}`,
          xe,
          ye,
          t.side === "up" ? 1 : -1,
          c.fg,
          c.panel,
          color,
        );
      }
    }
  }

  /** A running trade: target and stop lines run to the right edge so they stay in view. */
  private drawOpen(ctx: CanvasRenderingContext2D, t: OpenTrade, W: number, placed: Rect[]) {
    const c = this.s.colors;
    const xe = this.x(t.entry_time);
    const ye = this.y(t.entry_price);
    const yt = this.y(t.take_profit);
    const yl = this.y(t.level);
    if (xe === null || xe === undefined || ye === null || yt === null || yl === null) return;
    const col = t.side === "up" ? c.up : c.down;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    for (const [y, color] of [
      [yt, c.up],
      [yl, c.down],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(xe, Math.round(y) + 0.5);
      ctx.lineTo(W, Math.round(y) + 0.5);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = col;
    ctx.strokeStyle = c.panel;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(xe, ye, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (!this.s.layers.labels) return;
    ctx.font = `600 ${FONT}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = c.up;
    const tp = t.take_profit === t.target ? `TARGET ${fmt(t.target)}` : `TAKE-PROFIT ${fmt(t.take_profit)} (target ${fmt(t.target)})`;
    ctx.fillText(tp, W - 8, yt - 3);
    ctx.fillStyle = c.down;
    ctx.fillText(`STOP ${fmt(t.level)} (close ${t.side === "down" ? "above" : "below"})`, W - 8, yl - 3);
    pill(ctx, placed, `${t.side === "up" ? "▲" : "▼"} OPEN ${t.rule}`, xe, ye, t.side === "up" ? -1 : 1, c.fg, c.panel, col);
  }
}
