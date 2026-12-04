/**
 * Technical indicators for the chart page, computed in the browser over the loaded candles.
 * Every function returns one value per bar (NaN while there is not enough history yet).
 */

export type Candle = { time: number; open: number; high: number; low: number; close: number; volume?: number };
export type Line = number[];

const NaNs = (n: number): Line => new Array<number>(n).fill(NaN);

export function sma(src: Line, len: number): Line {
  const out = NaNs(src.length);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (Number.isNaN(v)) {
      sum = 0;
      count = 0;
      continue;
    }
    sum += v;
    count++;
    if (count > len) {
      sum -= src[i - len];
      count = len;
    }
    if (count === len) out[i] = sum / len;
  }
  return out;
}

export function ema(src: Line, len: number): Line {
  const out = NaNs(src.length);
  const k = 2 / (len + 1);
  let prev = NaN;
  let seed = 0;
  let seen = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (Number.isNaN(v)) continue;
    if (Number.isNaN(prev)) {
      seed += v;
      seen++;
      if (seen === len) {
        prev = seed / len;
        out[i] = prev;
      }
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's smoothing (RMA), as RSI and ATR use. */
export function rma(src: Line, len: number): Line {
  const out = NaNs(src.length);
  let prev = NaN;
  let seed = 0;
  let seen = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (Number.isNaN(v)) continue;
    if (Number.isNaN(prev)) {
      seed += v;
      seen++;
      if (seen === len) out[i] = prev = seed / len;
      continue;
    }
    out[i] = prev = (prev * (len - 1) + v) / len;
  }
  return out;
}

export function wma(src: Line, len: number): Line {
  const out = NaNs(src.length);
  const denom = (len * (len + 1)) / 2;
  for (let i = len - 1; i < src.length; i++) {
    let s = 0;
    for (let j = 0; j < len; j++) s += src[i - j] * (len - j);
    out[i] = s / denom;
  }
  return out;
}

function stdev(src: Line, len: number): Line {
  const mean = sma(src, len);
  const out = NaNs(src.length);
  for (let i = len - 1; i < src.length; i++) {
    let s = 0;
    for (let j = 0; j < len; j++) s += (src[i - j] - mean[i]) ** 2;
    out[i] = Math.sqrt(s / len);
  }
  return out;
}

const closes = (b: Candle[]) => b.map((x) => x.close);

export function trueRange(b: Candle[]): Line {
  return b.map((x, i) =>
    i === 0
      ? x.high - x.low
      : Math.max(x.high - x.low, Math.abs(x.high - b[i - 1].close), Math.abs(x.low - b[i - 1].close)),
  );
}

export const atr = (b: Candle[], len: number) => rma(trueRange(b), len);

export function bollinger(b: Candle[], len: number, mult: number) {
  const c = closes(b);
  const mid = sma(c, len);
  const sd = stdev(c, len);
  return {
    mid,
    upper: mid.map((m, i) => m + mult * sd[i]),
    lower: mid.map((m, i) => m - mult * sd[i]),
  };
}

export function keltner(b: Candle[], len: number, mult: number) {
  const mid = ema(closes(b), len);
  const a = atr(b, len);
  return { mid, upper: mid.map((m, i) => m + mult * a[i]), lower: mid.map((m, i) => m - mult * a[i]) };
}

export function donchian(b: Candle[], len: number) {
  const upper = NaNs(b.length);
  const lower = NaNs(b.length);
  for (let i = len - 1; i < b.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - len + 1; j <= i; j++) {
      hi = Math.max(hi, b[j].high);
      lo = Math.min(lo, b[j].low);
    }
    upper[i] = hi;
    lower[i] = lo;
  }
  return { upper, lower, mid: upper.map((u, i) => (u + lower[i]) / 2) };
}

/** Day of a bar time (seconds, IST written as UTC). */
export const dayOf = (t: number) => Math.floor(t / 86_400);

/** VWAP that restarts every session; with no volume each candle counts equally (the typical-price average). */
export function vwap(b: Candle[]): Line {
  const out = NaNs(b.length);
  let pv = 0;
  let vol = 0;
  let day = -1;
  for (let i = 0; i < b.length; i++) {
    const x = b[i];
    const d = dayOf(x.time);
    if (d !== day) {
      day = d;
      pv = 0;
      vol = 0;
    }
    const v = x.volume && x.volume > 0 ? x.volume : 1;
    pv += ((x.high + x.low + x.close) / 3) * v;
    vol += v;
    out[i] = pv / vol;
  }
  return out;
}

export function rsi(b: Candle[], len: number): Line {
  const c = closes(b);
  const up = c.map((v, i) => (i === 0 ? NaN : Math.max(v - c[i - 1], 0)));
  const down = c.map((v, i) => (i === 0 ? NaN : Math.max(c[i - 1] - v, 0)));
  const au = rma(up, len);
  const ad = rma(down, len);
  return au.map((u, i) => (ad[i] === 0 ? 100 : 100 - 100 / (1 + u / ad[i])));
}

export function macd(b: Candle[], fast: number, slow: number, signal: number) {
  const c = closes(b);
  const f = ema(c, fast);
  const s = ema(c, slow);
  const line = f.map((v, i) => v - s[i]);
  const sig = ema(line, signal);
  return { line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
}

export function stochastic(b: Candle[], len: number, smoothK: number, smoothD: number) {
  const raw = NaNs(b.length);
  for (let i = len - 1; i < b.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - len + 1; j <= i; j++) {
      hi = Math.max(hi, b[j].high);
      lo = Math.min(lo, b[j].low);
    }
    raw[i] = hi === lo ? 50 : ((b[i].close - lo) / (hi - lo)) * 100;
  }
  const k = sma(raw, smoothK);
  return { k, d: sma(k, smoothD) };
}

export function cci(b: Candle[], len: number): Line {
  const tp = b.map((x) => (x.high + x.low + x.close) / 3);
  const m = sma(tp, len);
  const out = NaNs(b.length);
  for (let i = len - 1; i < b.length; i++) {
    let dev = 0;
    for (let j = 0; j < len; j++) dev += Math.abs(tp[i - j] - m[i]);
    dev /= len;
    out[i] = dev === 0 ? 0 : (tp[i] - m[i]) / (0.015 * dev);
  }
  return out;
}

export function williamsR(b: Candle[], len: number): Line {
  const { upper, lower } = donchian(b, len);
  return b.map((x, i) => (upper[i] === lower[i] ? -50 : ((upper[i] - x.close) / (upper[i] - lower[i])) * -100));
}

export function adx(b: Candle[], len: number) {
  const plusDM = NaNs(b.length);
  const minusDM = NaNs(b.length);
  for (let i = 1; i < b.length; i++) {
    const up = b[i].high - b[i - 1].high;
    const down = b[i - 1].low - b[i].low;
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const tr = trueRange(b);
  tr[0] = NaN;
  const atrL = rma(tr, len);
  const p = rma(plusDM, len).map((v, i) => (100 * v) / atrL[i]);
  const m = rma(minusDM, len).map((v, i) => (100 * v) / atrL[i]);
  const dx = p.map((v, i) => (v + m[i] === 0 ? 0 : (100 * Math.abs(v - m[i])) / (v + m[i])));
  return { adx: rma(dx, len), plus: p, minus: m };
}

/** Supertrend: an ATR band that flips sides when price closes through it. dir 1 = up, -1 = down. */
export function supertrend(b: Candle[], len: number, mult: number) {
  const a = atr(b, len);
  const line = NaNs(b.length);
  const dir = new Array<number>(b.length).fill(0);
  let upper = NaN;
  let lower = NaN;
  let d = 1;
  for (let i = 0; i < b.length; i++) {
    if (Number.isNaN(a[i])) continue;
    const hl2 = (b[i].high + b[i].low) / 2;
    const bu = hl2 + mult * a[i];
    const bl = hl2 - mult * a[i];
    const pc = i > 0 ? b[i - 1].close : b[i].close;
    upper = Number.isNaN(upper) || bu < upper || pc > upper ? bu : upper;
    lower = Number.isNaN(lower) || bl > lower || pc < lower ? bl : lower;
    if (d === 1 && b[i].close < lower) d = -1;
    else if (d === -1 && b[i].close > upper) d = 1;
    line[i] = d === 1 ? lower : upper;
    dir[i] = d;
  }
  return { line, dir };
}

/** Parabolic SAR. */
export function psar(b: Candle[], step = 0.02, max = 0.2): Line {
  const out = NaNs(b.length);
  if (b.length < 2) return out;
  let up = b[1].close >= b[0].close;
  let af = step;
  let ep = up ? b[0].high : b[0].low;
  let sar = up ? b[0].low : b[0].high;
  for (let i = 1; i < b.length; i++) {
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, b[i - 1].low, i > 1 ? b[i - 2].low : b[i - 1].low);
      if (b[i].low < sar) {
        up = false;
        sar = ep;
        ep = b[i].low;
        af = step;
      } else if (b[i].high > ep) {
        ep = b[i].high;
        af = Math.min(af + step, max);
      }
    } else {
      sar = Math.max(sar, b[i - 1].high, i > 1 ? b[i - 2].high : b[i - 1].high);
      if (b[i].high > sar) {
        up = true;
        sar = ep;
        ep = b[i].high;
        af = step;
      } else if (b[i].low < ep) {
        ep = b[i].low;
        af = Math.min(af + step, max);
      }
    }
    out[i] = sar;
  }
  return out;
}

export function ichimoku(b: Candle[], conv = 9, base = 26, spanB = 52) {
  const mid = (len: number) => donchian(b, len).mid;
  const tenkan = mid(conv);
  const kijun = mid(base);
  return { tenkan, kijun, spanA: tenkan.map((t, i) => (t + kijun[i]) / 2), spanB: mid(spanB) };
}

export function obv(b: Candle[]): Line {
  let total = 0;
  return b.map((x, i) => {
    if (i > 0) total += x.close > b[i - 1].close ? (x.volume ?? 0) : x.close < b[i - 1].close ? -(x.volume ?? 0) : 0;
    return total;
  });
}

/** Heikin-Ashi candles. */
export function heikinAshi(b: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < b.length; i++) {
    const x = b[i];
    const close = (x.open + x.high + x.low + x.close) / 4;
    const open = i === 0 ? (x.open + x.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    out.push({ time: x.time, open, close, high: Math.max(x.high, open, close), low: Math.min(x.low, open, close), volume: x.volume });
  }
  return out;
}

// ---- daily facts from intraday bars --------------------------------------------------------------

export type DayBar = { day: number; start: number; end: number; open: number; high: number; low: number; close: number };

/** The loaded intraday bars rolled up to sessions (start/end are bar times). */
export function sessions(b: Candle[]): DayBar[] {
  const out: DayBar[] = [];
  for (const x of b) {
    const d = dayOf(x.time);
    const last = out[out.length - 1];
    if (!last || last.day !== d) out.push({ day: d, start: x.time, end: x.time, open: x.open, high: x.high, low: x.low, close: x.close });
    else {
      last.end = x.time;
      last.high = Math.max(last.high, x.high);
      last.low = Math.min(last.low, x.low);
      last.close = x.close;
    }
  }
  return out;
}

export type PivotKind = "classic" | "fibonacci" | "camarilla";

export function pivotLevels(kind: PivotKind, h: number, l: number, c: number): [string, number][] {
  const p = (h + l + c) / 3;
  const r = h - l;
  if (kind === "fibonacci")
    return [["R3", p + r], ["R2", p + 0.618 * r], ["R1", p + 0.382 * r], ["P", p], ["S1", p - 0.382 * r], ["S2", p - 0.618 * r], ["S3", p - r]];
  if (kind === "camarilla")
    return [["R4", c + (r * 1.1) / 2], ["R3", c + (r * 1.1) / 4], ["R2", c + (r * 1.1) / 6], ["R1", c + (r * 1.1) / 12], ["S1", c - (r * 1.1) / 12], ["S2", c - (r * 1.1) / 6], ["S3", c - (r * 1.1) / 4], ["S4", c - (r * 1.1) / 2]];
  return [["R3", h + 2 * (p - l)], ["R2", p + r], ["R1", 2 * p - l], ["P", p], ["S1", 2 * p - h], ["S2", p - r], ["S3", l - 2 * (h - p)]];
}

// ---- candlestick patterns ------------------------------------------------------------------------

export type Pattern = { time: number; name: string; bull: boolean | null };

/** A few well-known one- to three-candle patterns, judged against the recent average candle size. */
export function patterns(b: Candle[]): Pattern[] {
  const out: Pattern[] = [];
  const body = (x: Candle) => Math.abs(x.close - x.open);
  const range = (x: Candle) => x.high - x.low;
  const avgRange = sma(b.map(range), 20);
  const trend = ema(closes(b), 10);
  for (let i = 2; i < b.length; i++) {
    const x = b[i];
    const p = b[i - 1];
    const q = b[i - 2];
    const ar = avgRange[i];
    if (Number.isNaN(ar) || ar === 0) continue;
    const r = range(x);
    const upper = x.high - Math.max(x.open, x.close);
    const lower = Math.min(x.open, x.close) - x.low;
    const falling = b[i - 1].close < trend[i - 1];
    const rising = b[i - 1].close > trend[i - 1];
    const bigEnough = r > ar * 0.6;
    if (p.close < p.open && x.close > x.open && x.open <= p.close && x.close >= p.open && body(x) > body(p) && falling)
      out.push({ time: x.time, name: "Bullish engulfing", bull: true });
    else if (p.close > p.open && x.close < x.open && x.open >= p.close && x.close <= p.open && body(x) > body(p) && rising)
      out.push({ time: x.time, name: "Bearish engulfing", bull: false });
    else if (bigEnough && lower >= 2 * body(x) && upper <= body(x) * 0.6 && falling)
      out.push({ time: x.time, name: "Hammer", bull: true });
    else if (bigEnough && upper >= 2 * body(x) && lower <= body(x) * 0.6 && rising)
      out.push({ time: x.time, name: "Shooting star", bull: false });
    else if (
      q.close < q.open && body(q) > ar * 0.6 && body(p) < ar * 0.25 && x.close > x.open && x.close > (q.open + q.close) / 2
    )
      out.push({ time: x.time, name: "Morning star", bull: true });
    else if (
      q.close > q.open && body(q) > ar * 0.6 && body(p) < ar * 0.25 && x.close < x.open && x.close < (q.open + q.close) / 2
    )
      out.push({ time: x.time, name: "Evening star", bull: false });
    else if (bigEnough && body(x) <= r * 0.08) out.push({ time: x.time, name: "Doji", bull: null });
  }
  return out;
}

// ---- auto support / resistance ------------------------------------------------------------------

/** Swing highs and lows (a bar higher/lower than `n` bars on each side), clustered into levels. */
export function supportResistance(b: Candle[], n = 5, maxLevels = 6): { price: number; touches: number; kind: "S" | "R" }[] {
  if (b.length < n * 2 + 1) return [];
  const pts: number[] = [];
  for (let i = n; i < b.length - n; i++) {
    let hi = true;
    let lo = true;
    for (let j = i - n; j <= i + n; j++) {
      if (j === i) continue;
      if (b[j].high >= b[i].high) hi = false;
      if (b[j].low <= b[i].low) lo = false;
    }
    if (hi) pts.push(b[i].high);
    if (lo) pts.push(b[i].low);
  }
  const ar = atr(b, 14).filter((v) => !Number.isNaN(v));
  const tol = (ar.length ? ar[ar.length - 1] : (b[b.length - 1].close * 0.002)) * 0.6;
  pts.sort((a, c) => a - c);
  const clusters: { sum: number; n: number }[] = [];
  for (const p of pts) {
    const last = clusters[clusters.length - 1];
    if (last && p - last.sum / last.n <= tol) {
      last.sum += p;
      last.n++;
    } else clusters.push({ sum: p, n: 1 });
  }
  const close = b[b.length - 1].close;
  return clusters
    .filter((c) => c.n >= 2)
    .sort((a, c) => c.n - a.n)
    .slice(0, maxLevels)
    .map((c) => ({ price: c.sum / c.n, touches: c.n, kind: c.sum / c.n >= close ? ("R" as const) : ("S" as const) }))
    .sort((a, c) => c.price - a.price);
}

// ---- technical summary ---------------------------------------------------------------------------

export type Verdict = "Strong sell" | "Sell" | "Neutral" | "Buy" | "Strong buy";
export type Signal = { name: string; value: number; action: "Buy" | "Sell" | "Neutral" };

const last = (l: Line) => {
  for (let i = l.length - 1; i >= 0; i--) if (!Number.isNaN(l[i])) return l[i];
  return NaN;
};

const verdict = (buy: number, sell: number, total: number): Verdict => {
  if (!total) return "Neutral";
  const score = (buy - sell) / total;
  return score >= 0.5 ? "Strong buy" : score >= 0.15 ? "Buy" : score <= -0.5 ? "Strong sell" : score <= -0.15 ? "Sell" : "Neutral";
};

/** A buy / sell reading per indicator and moving average, like a technical-analysis summary page. */
export function technicalSummary(b: Candle[]) {
  const c = b.length ? b[b.length - 1].close : NaN;
  const cl = closes(b);
  const osc: Signal[] = [];
  const r = last(rsi(b, 14));
  osc.push({ name: "RSI (14)", value: r, action: r < 30 ? "Buy" : r > 70 ? "Sell" : r > 55 ? "Buy" : r < 45 ? "Sell" : "Neutral" });
  const st = stochastic(b, 14, 3, 3);
  const k = last(st.k);
  osc.push({ name: "Stoch %K (14,3)", value: k, action: k < 20 ? "Buy" : k > 80 ? "Sell" : "Neutral" });
  const m = macd(b, 12, 26, 9);
  const mh = last(m.hist);
  osc.push({ name: "MACD (12,26)", value: last(m.line), action: mh > 0 ? "Buy" : mh < 0 ? "Sell" : "Neutral" });
  const a = adx(b, 14);
  const adxV = last(a.adx);
  osc.push({
    name: "ADX (14)",
    value: adxV,
    action: adxV < 20 ? "Neutral" : last(a.plus) > last(a.minus) ? "Buy" : "Sell",
  });
  const cc = last(cci(b, 20));
  osc.push({ name: "CCI (20)", value: cc, action: cc > 100 ? "Buy" : cc < -100 ? "Sell" : "Neutral" });
  const w = last(williamsR(b, 14));
  osc.push({ name: "Williams %R", value: w, action: w < -80 ? "Buy" : w > -20 ? "Sell" : "Neutral" });
  const stt = supertrend(b, 10, 3);
  const sd = stt.dir[stt.dir.length - 1] ?? 0;
  osc.push({ name: "Supertrend (10,3)", value: last(stt.line), action: sd > 0 ? "Buy" : sd < 0 ? "Sell" : "Neutral" });

  const mas: Signal[] = [];
  for (const len of [5, 10, 20, 50, 100, 200]) {
    for (const [kind, fn] of [["SMA", sma], ["EMA", ema]] as const) {
      const v = last(fn(cl, len));
      if (Number.isNaN(v)) continue;
      mas.push({ name: `${kind} ${len}`, value: v, action: c > v ? "Buy" : c < v ? "Sell" : "Neutral" });
    }
  }
  const count = (s: Signal[], act: Signal["action"]) => s.filter((x) => x.action === act && !Number.isNaN(x.value)).length;
  const valid = (s: Signal[]) => s.filter((x) => !Number.isNaN(x.value)).length;
  const ob = count(osc, "Buy");
  const os = count(osc, "Sell");
  const mb = count(mas, "Buy");
  const ms = count(mas, "Sell");
  return {
    oscillators: osc,
    movingAverages: mas,
    oscVerdict: verdict(ob, os, valid(osc)),
    maVerdict: verdict(mb, ms, valid(mas)),
    overall: verdict(ob + mb, os + ms, valid(osc) + valid(mas)),
    counts: { buy: ob + mb, sell: os + ms, neutral: valid(osc) + valid(mas) - ob - mb - os - ms },
  };
}

// ---- session levels: previous day, CPR, opening range, VWAP bands -------------------------------

/** One value per bar from each session's previous session (NaN on the first session and on each session's last bar, so days don't join). */
function perSession(b: Candle[], f: (prev: DayBar, day: DayBar) => number[]): Line[] {
  const days = sessions(b);
  const n = f(days[0] ?? { day: 0, start: 0, end: 0, open: 0, high: 0, low: 0, close: 0 }, days[0] ?? { day: 0, start: 0, end: 0, open: 0, high: 0, low: 0, close: 0 }).length;
  const out: Line[] = Array.from({ length: n }, () => NaNs(b.length));
  let di = 0;
  for (let i = 0; i < b.length; i++) {
    const d = dayOf(b[i].time);
    while (di < days.length && days[di].day < d) di++;
    if (di === 0) continue;
    const lastOfDay = i + 1 >= b.length || dayOf(b[i + 1].time) !== d;
    if (lastOfDay) continue;
    const v = f(days[di - 1], days[di]);
    for (let k = 0; k < n; k++) out[k][i] = v[k];
  }
  return out;
}

/** Previous session's high, low and close. */
export const prevDay = (b: Candle[]) => perSession(b, (p) => [p.high, p.low, p.close]);

/** Central Pivot Range from the previous session: [TC, P, BC]. A narrow CPR often comes before a trending day. */
export function cpr(b: Candle[]) {
  return perSession(b, (p) => {
    const pivot = (p.high + p.low + p.close) / 3;
    const bc = (p.high + p.low) / 2;
    const tc = 2 * pivot - bc;
    return [Math.max(tc, bc), pivot, Math.min(tc, bc)];
  });
}

/** Opening range: the high and low of each session's first `minutes`, drawn once the range is complete. */
export function openingRange(b: Candle[], minutes: number) {
  const hi = NaNs(b.length);
  const lo = NaNs(b.length);
  let day = -1;
  let start = 0;
  let h = -Infinity;
  let l = Infinity;
  for (let i = 0; i < b.length; i++) {
    const x = b[i];
    const d = dayOf(x.time);
    if (d !== day) {
      day = d;
      start = x.time;
      h = -Infinity;
      l = Infinity;
    }
    const lastOfDay = i + 1 >= b.length || dayOf(b[i + 1].time) !== d;
    if (x.time < start + minutes * 60) {
      h = Math.max(h, x.high);
      l = Math.min(l, x.low);
      continue;
    }
    if (lastOfDay || !Number.isFinite(h)) continue;
    hi[i] = h;
    lo[i] = l;
  }
  return { hi, lo };
}

/** Session VWAP with ±1 and ±2 standard-deviation bands. */
export function vwapBands(b: Candle[]) {
  const mid = NaNs(b.length);
  const u1 = NaNs(b.length);
  const l1 = NaNs(b.length);
  const u2 = NaNs(b.length);
  const l2 = NaNs(b.length);
  let day = -1;
  let w = 0;
  let pv = 0;
  let pv2 = 0;
  for (let i = 0; i < b.length; i++) {
    const x = b[i];
    const d = dayOf(x.time);
    if (d !== day) {
      day = d;
      w = pv = pv2 = 0;
    }
    const v = x.volume && x.volume > 0 ? x.volume : 1;
    const tp = (x.high + x.low + x.close) / 3;
    w += v;
    pv += tp * v;
    pv2 += tp * tp * v;
    const m = pv / w;
    const sd = Math.sqrt(Math.max(0, pv2 / w - m * m));
    mid[i] = m;
    u1[i] = m + sd;
    l1[i] = m - sd;
    u2[i] = m + 2 * sd;
    l2[i] = m - 2 * sd;
  }
  return { mid, u1, l1, u2, l2 };
}

export type Swing = { i: number; time: number; price: number; high: boolean; label: "HH" | "HL" | "LH" | "LL" | "H" | "L" };

/** Swing highs / lows (`n` candles each side), labelled against the previous swing of the same kind. */
export function structure(b: Candle[], n = 3): Swing[] {
  const out: Swing[] = [];
  let lastH: number | null = null;
  let lastL: number | null = null;
  for (let i = n; i < b.length - n; i++) {
    let isH = true;
    let isL = true;
    for (let j = i - n; j <= i + n; j++) {
      if (j === i) continue;
      if (b[j].high >= b[i].high) isH = false;
      if (b[j].low <= b[i].low) isL = false;
    }
    if (isH) {
      out.push({ i, time: b[i].time, price: b[i].high, high: true, label: lastH === null ? "H" : b[i].high > lastH ? "HH" : "LH" });
      lastH = b[i].high;
    }
    if (isL) {
      out.push({ i, time: b[i].time, price: b[i].low, high: false, label: lastL === null ? "L" : b[i].low > lastL ? "HL" : "LL" });
      lastL = b[i].low;
    }
  }
  return out;
}
