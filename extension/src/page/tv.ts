/**
 * Everything that touches TradingView's undocumented in-page objects lives here, so a TradingView
 * update only ever breaks this file. Each accessor fails soft (returns null) instead of throwing.
 *
 *   TradingViewApi.activeChart()           the focused chart of the layout
 *     .chartModel().mainSeries().bars()    loaded candles: valueAt(i) -> [time, o, h, l, c, v]
 *     .chartModel().timeScale()            indexToCoordinate(i) -> x in the pane
 *     mainSeries().priceScale()            priceToCoordinate(price, firstValue) -> y in the pane
 *     .chartWidget().paneWidgets()         pane DOM (canvasElement)
 */
import type { Bar } from "@trend/core/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

declare global {
  interface Window {
    TradingViewApi?: Any;
  }
}

export type ChartBars = { bars: Bar[]; index: Map<number, number> };

export class TvChart {
  private constructor(private readonly ch: Any) {}

  static active(): TvChart | null {
    try {
      const ch = window.TradingViewApi?.activeChart?.();
      return ch && ch.chartModel?.() ? new TvChart(ch) : null;
    } catch {
      return null;
    }
  }

  private get model(): Any {
    return this.ch.chartModel();
  }

  private get series(): Any {
    return this.model.mainSeries();
  }

  symbol(): string {
    try {
      return String(this.ch.symbol());
    } catch {
      return "";
    }
  }

  resolution(): string {
    try {
      return String(this.ch.resolution());
    } catch {
      return "";
    }
  }

  /** "market" while NSE is trading; then the last candle is still forming. */
  marketOpen(): boolean {
    try {
      return this.ch.marketStatus().value() === "market";
    } catch {
      return false;
    }
  }

  readBars(): ChartBars | null {
    try {
      const b = this.series.bars();
      if (!b || b.size() === 0) return { bars: [], index: new Map() };
      const bars: Bar[] = [];
      const index = new Map<number, number>();
      for (let i = b.firstIndex(); i <= b.lastIndex(); i++) {
        const v = b.valueAt(i);
        if (!v) continue;
        const [time, open, high, low, close] = v as number[];
        if (![time, open, high, low, close].every(Number.isFinite)) continue;
        bars.push({ time, open, high, low, close });
        index.set(time, i);
      }
      return { bars, index };
    } catch {
      return null;
    }
  }

  /** Ask TradingView to load older candles (as if the user scrolled left). */
  requestMore(count: number): boolean {
    try {
      const s = this.series;
      if (s.requestMoreDataAvailable && !s.requestMoreDataAvailable()) return false;
      s.requestMoreData(count);
      return true;
    } catch {
      return false;
    }
  }

  /** The main pane's canvas; coordinates from x()/y() are relative to its top-left corner. */
  paneCanvas(): HTMLCanvasElement | null {
    try {
      const widgets: Any[] = this.ch.chartWidget().paneWidgets();
      const mainPane = this.model.paneForSource?.(this.series);
      const w = widgets.find((p) => mainPane && p.state?.() === mainPane) ?? widgets[0];
      return (w?.canvasElement?.() as HTMLCanvasElement) ?? null;
    } catch {
      return null;
    }
  }

  x(barIndex: number): number | null {
    try {
      const v = this.model.timeScale().indexToCoordinate(barIndex);
      return Number.isFinite(v) ? v : null;
    } catch {
      return null;
    }
  }

  y(price: number): number | null {
    try {
      const s = this.series;
      const fv = s.firstValue();
      if (fv === null || fv === undefined) return null;
      const v = s.priceScale().priceToCoordinate(price, fv);
      return Number.isFinite(v) ? v : null;
    } catch {
      return null;
    }
  }

  barSpacing(): number {
    try {
      return this.model.timeScale().barSpacing();
    } catch {
      return 6;
    }
  }

  /** Changes whenever the visible area moves: used to repaint only when needed. */
  viewKey(): string {
    try {
      const ts = this.model.timeScale();
      return `${ts.barSpacing()}|${ts.rightOffset()}|${ts.width()}|${this.y(0)}|${this.y(10_000)}`;
    } catch {
      return "";
    }
  }

  isDark(): boolean {
    return document.documentElement.classList.contains("theme-dark");
  }
}
