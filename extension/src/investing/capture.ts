/**
 * Investing.com chart candles, as the chart itself loads them.
 *
 * Investing.com's chart asks its own API for candles, page by page:
 *   https://endpoints.investing.com/pd-instruments/v1/instruments/17940/charts/candles/pt5m?limit=160
 *   …/candles/pt5m?limit=5000&cursor=…   (older pages, as you scroll back)
 * and gets   {"candles":[{"t":"2026-11-25T07:30:00Z","o":…,"h":…,"l":…,"c":…,"v":…}, …]}
 *
 * The extension makes no requests of its own: it keeps a copy of every candle page the chart reads,
 * merged by time, per instrument and timeframe. Nothing leaves the page until you click Send.
 */

export type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };

export type Key = { instrument: string; interval: string };

/** Investing.com instrument ids we know by name. Only Nifty 50 is stored by the Trend app. */
export const INSTRUMENTS: Record<string, string> = { "17940": "Nifty 50" };
export const NIFTY = "17940";

const URL_RE = /\/instruments\/(\d+)\/charts\/candles\/([a-z0-9]+)(?:[/?#]|$)/i;

/** Investing.com's period ("pt5m", "pt1h", "p1d", "p1w", "p1m") -> our timeframe name ("5m", "1h", "1D", …). */
export function intervalOf(period: string): string | null {
  const p = period.toLowerCase();
  let m = /^pt(\d+)([mh])$/.exec(p);
  if (m) return `${Number(m[1])}${m[2]}`;
  m = /^p(\d+)([dwm])$/.exec(p);
  if (m) return `${Number(m[1])}${m[2].toUpperCase()}`;
  return null;
}

/** The instrument and timeframe of a candle request, or null for any other URL. */
export function parseCandleUrl(url: string): Key | null {
  const m = URL_RE.exec(url);
  if (!m) return null;
  const interval = intervalOf(m[2]);
  return interval ? { instrument: m[1], interval } : null;
}

const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN);

/** ISO string, Unix seconds or Unix milliseconds -> Unix seconds. */
function timeOf(v: unknown): number {
  if (typeof v === "string" && !/^\d+(\.\d+)?$/.test(v)) {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? Math.round(ms / 1000) : NaN;
  }
  const n = num(v);
  if (!Number.isFinite(n)) return NaN;
  return n > 1e12 ? Math.round(n / 1000) : Math.round(n);
}

function pick(o: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) if (k in o) return o[k];
  return undefined;
}

/** The candles in a response body. Tolerates the field names a later chart version might switch to. */
export function parseCandles(body: unknown): Candle[] {
  const root = body as Record<string, unknown> | null;
  const list = Array.isArray(body)
    ? body
    : root && typeof root === "object"
      ? (pick(root, "candles", "data", "items", "results") as unknown)
      : null;
  if (!Array.isArray(list)) return [];
  const out: Candle[] = [];
  for (const raw of list) {
    let c: Candle;
    if (Array.isArray(raw)) {
      c = { time: timeOf(raw[0]), open: num(raw[1]), high: num(raw[2]), low: num(raw[3]), close: num(raw[4]), volume: num(raw[5] ?? 0) };
    } else if (raw && typeof raw === "object") {
      const o = raw as Record<string, unknown>;
      c = {
        time: timeOf(pick(o, "t", "time", "timestamp", "date", "start")),
        open: num(pick(o, "o", "open")),
        high: num(pick(o, "h", "high")),
        low: num(pick(o, "l", "low")),
        close: num(pick(o, "c", "close")),
        volume: num(pick(o, "v", "volume") ?? 0),
      };
    } else continue;
    if (!Number.isFinite(c.volume)) c.volume = 0;
    if ([c.time, c.open, c.high, c.low, c.close].every(Number.isFinite)) out.push(c);
  }
  return out;
}

export type Summary = Key & { name: string; count: number; first: number; last: number };

/** Every candle seen so far, per instrument and timeframe; a later copy of the same candle wins. */
export class CandleStore {
  private sets = new Map<string, Map<number, Candle>>();

  private static id(k: Key) {
    return `${k.instrument}|${k.interval}`;
  }

  add(key: Key, candles: Candle[]): number {
    if (!candles.length) return 0;
    const id = CandleStore.id(key);
    let set = this.sets.get(id);
    if (!set) this.sets.set(id, (set = new Map()));
    const before = set.size;
    for (const c of candles) set.set(c.time, c);
    return set.size - before;
  }

  candles(key: Key): Candle[] {
    const set = this.sets.get(CandleStore.id(key));
    return set ? [...set.values()].sort((a, b) => a.time - b.time) : [];
  }

  summaries(): Summary[] {
    const out: Summary[] = [];
    for (const [id, set] of this.sets) {
      const [instrument, interval] = id.split("|");
      let first = Infinity;
      let last = -Infinity;
      for (const t of set.keys()) {
        if (t < first) first = t;
        if (t > last) last = t;
      }
      out.push({ instrument, interval, name: INSTRUMENTS[instrument] ?? `Instrument ${instrument}`, count: set.size, first, last });
    }
    return out.sort((a, b) => (a.instrument === b.instrument ? a.interval.localeCompare(b.interval) : a.instrument.localeCompare(b.instrument)));
  }
}

/** IST calendar day of a Unix time (the Trend app keeps NSE sessions in IST). */
export const istDay = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(0, 10);
export const istTime = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(11, 16);
