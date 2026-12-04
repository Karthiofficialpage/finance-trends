/**
 * The chart's Advisor: reads the loaded candles with well-known methods and turns them into one
 * bias, the reasons for it, the levels that matter, and "if this, then that" scenarios.
 *
 * - Trend: EMA 20/50 stack, Supertrend (10,3), ADX (14), market structure (HH/HL vs LH/LL), session VWAP
 * - Momentum: RSI (14), MACD (12,26,9) histogram, Stochastic (14,3,3)
 * - Levels (intraday): CPR, 15-minute opening range breakout, previous day high/low
 * - Mean reversion: Bollinger %B and squeeze, VWAP ±2σ
 * - Candlestick patterns on the last candles
 * - Our strategy: the next close that would trigger a BUY or SELL on its grid
 *
 * The market regime (trending / ranging / squeeze) sets how much trend vs mean-reversion readings count.
 * Each binary reading also gets its evidence from the loaded history: when the same reading was true,
 * how often price was higher `HORIZON` candles later, and by how much on average.
 *
 * A reading of past candles, not advice.
 */
import * as ind from "./indicators";
import type { Candle } from "./indicators";
import type { ChartStrategy } from "./strategy-view";

export type Dir = 1 | -1 | 0;
export type Evidence = { n: number; up: number; avg: number };
export type Check = {
  group: "Trend" | "Momentum" | "Levels" | "Mean reversion" | "Pattern" | "Strategy";
  name: string;
  dir: Dir;
  weight: number;
  detail: string;
  evidence?: Evidence;
};
export type Scenario = { side: "up" | "down"; trigger: number; triggerLabel: string; target: number; targetLabel: string; stop: number; rr: number };
export type KeyLevel = { label: string; price: number; dist: number };
export type Advice = {
  ok: true;
  score: number; // -100 (bearish) .. +100 (bullish)
  bias: "Strong bullish" | "Bullish" | "Neutral" | "Bearish" | "Strong bearish";
  confidence: "Low" | "Medium" | "High";
  regime: { label: "Trending up" | "Trending down" | "Ranging" | "Squeeze"; detail: string };
  headline: string;
  close: number;
  atr: number;
  horizon: number;
  checks: Check[];
  above: KeyLevel[];
  below: KeyLevel[];
  scenarios: Scenario[];
};

const HORIZON = 6;
const last = (l: number[]) => l[l.length - 1];
const fmt = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** How often price was higher `h` candles after the bars where `when(i)` held, and the average move. */
function evidence(b: Candle[], when: (i: number) => boolean, h = HORIZON, skip = 60): Evidence | undefined {
  let n = 0;
  let up = 0;
  let sum = 0;
  for (let i = skip; i < b.length - h; i++) {
    if (!when(i)) continue;
    const d = b[i + h].close - b[i].close;
    n++;
    sum += d;
    if (d > 0) up++;
  }
  return n >= 30 ? { n, up: Math.round((up / n) * 100), avg: Math.round((sum / n) * 100) / 100 } : undefined;
}

export function advise(b: Candle[], intraday: boolean, strategy: ChartStrategy | null): Advice | { ok: false; message: string } {
  if (b.length < 80) return { ok: false, message: "Load at least 80 candles for the Advisor." };
  const n = b.length;
  const i = n - 1;
  const c = b[i].close;
  const closes = b.map((x) => x.close);
  const atrL = ind.atr(b, 14);
  const atr = last(atrL);

  const e20 = ind.ema(closes, 20);
  const e50 = ind.ema(closes, 50);
  const st = ind.supertrend(b, 10, 3);
  const ad = ind.adx(b, 14);
  const r = ind.rsi(b, 14);
  const m = ind.macd(b, 12, 26, 9);
  const so = ind.stochastic(b, 14, 3, 3);
  const bb = ind.bollinger(b, 20, 2);
  const vw = ind.vwapBands(b);
  const adx = last(ad.adx);
  const trending = adx >= 25;

  // Bollinger bandwidth: in the lowest fifth of the last 120 candles = a squeeze
  const bw = bb.upper.map((u, k) => (u - bb.lower[k]) / bb.mid[k]);
  const recentBw = bw.slice(-120).filter(Number.isFinite).sort((a, z) => a - z);
  const squeeze = recentBw.length > 40 && last(bw) <= recentBw[Math.floor(recentBw.length * 0.2)];
  const trendW = trending ? 1.4 : 0.8;
  const revW = trending ? 0.6 : 1.3;

  const checks: Check[] = [];
  const add = (x: Check) => checks.push(x);

  // ---- trend
  const stack = (k: number) => (b[k].close > e20[k] && e20[k] > e50[k] ? 1 : b[k].close < e20[k] && e20[k] < e50[k] ? -1 : 0);
  const sNow = stack(i);
  add({
    group: "Trend",
    name: "EMA 20 / 50 stack",
    dir: sNow as Dir,
    weight: 1.2 * trendW,
    detail:
      sNow > 0
        ? `Close ${fmt(c)} above EMA 20 (${fmt(last(e20))}) above EMA 50 (${fmt(last(e50))}).`
        : sNow < 0
          ? `Close ${fmt(c)} below EMA 20 (${fmt(last(e20))}) below EMA 50 (${fmt(last(e50))}).`
          : "Price and the EMAs are mixed: no clean stack.",
    evidence: sNow !== 0 ? evidence(b, (k) => stack(k) === sNow) : undefined,
  });
  const sd = st.dir[i] as Dir;
  add({
    group: "Trend",
    name: "Supertrend (10, 3)",
    dir: sd,
    weight: 1.0 * trendW,
    detail: `${sd > 0 ? "Up" : "Down"}: the line is at ${fmt(last(st.line))}, ${fmt(Math.abs(c - last(st.line)))} pts ${sd > 0 ? "below" : "above"} price. A close through it flips it.`,
    evidence: evidence(b, (k) => st.dir[k] === sd),
  });
  const sw = ind.structure(b, 3);
  const lastH = [...sw].reverse().find((x) => x.high);
  const lastL = [...sw].reverse().find((x) => !x.high);
  const msDir: Dir = lastH && lastL ? (lastH.label === "HH" && lastL.label === "HL" ? 1 : lastH.label === "LH" && lastL.label === "LL" ? -1 : 0) : 0;
  add({
    group: "Trend",
    name: "Market structure",
    dir: msDir,
    weight: 1.0 * trendW,
    detail: lastH && lastL ? `Last swing high ${lastH.label} ${fmt(lastH.price)}, last swing low ${lastL.label} ${fmt(lastL.price)}.` : "Not enough swings yet.",
  });
  add({
    group: "Trend",
    name: `ADX ${adx.toFixed(0)} (trend strength)`,
    dir: adx >= 20 ? (last(ad.plus) > last(ad.minus) ? 1 : -1) : 0,
    weight: adx >= 25 ? 0.8 : 0.3,
    detail: `${adx >= 25 ? "A trend is in force" : adx >= 20 ? "A trend is forming" : "No real trend"}; +DI ${last(ad.plus).toFixed(0)} vs −DI ${last(ad.minus).toFixed(0)}.`,
  });
  if (intraday) {
    const vDir: Dir = c > last(vw.mid) ? 1 : -1;
    add({
      group: "Trend",
      name: "Session VWAP",
      dir: vDir,
      weight: 1.0,
      detail: `Price ${vDir > 0 ? "above" : "below"} VWAP ${fmt(last(vw.mid))} by ${fmt(Math.abs(c - last(vw.mid)))} pts: ${vDir > 0 ? "buyers" : "sellers"} control the session on average.`,
      evidence: evidence(b, (k) => (b[k].close > vw.mid[k] ? 1 : -1) === vDir),
    });
  }

  // ---- momentum
  const rv = last(r);
  const rDir: Dir = rv >= 55 ? 1 : rv <= 45 ? -1 : 0;
  add({
    group: "Momentum",
    name: `RSI ${rv.toFixed(1)}`,
    dir: rv >= 70 || rv <= 30 ? 0 : rDir,
    weight: 0.8,
    detail:
      rv >= 70
        ? "Overbought: momentum is strong but stretched; chasing longs here has a worse reward to risk."
        : rv <= 30
          ? "Oversold: momentum is weak but stretched; chasing shorts here has a worse reward to risk."
          : rDir > 0
            ? "Above 55: bullish momentum."
            : rDir < 0
              ? "Below 45: bearish momentum."
              : "Between 45 and 55: no momentum edge.",
    evidence: evidence(b, (k) => (rDir > 0 ? r[k] >= 55 && r[k] < 70 : rDir < 0 ? r[k] <= 45 && r[k] > 30 : r[k] > 45 && r[k] < 55)),
  });
  const h0 = last(m.hist);
  const h1 = m.hist[i - 1];
  const mDir: Dir = h0 > 0 ? 1 : h0 < 0 ? -1 : 0;
  add({
    group: "Momentum",
    name: "MACD histogram",
    dir: mDir,
    weight: 0.8,
    detail: `${h0 >= 0 ? "Positive" : "Negative"} (${h0.toFixed(2)}) and ${Math.abs(h0) > Math.abs(h1) ? "growing" : "fading"}${(h0 > 0) !== (h1 > 0) ? ": it just crossed" : ""}.`,
    evidence: evidence(b, (k) => (m.hist[k] > 0 ? 1 : -1) === mDir),
  });
  const k0 = last(so.k);
  const d0 = last(so.d);
  const crossUp = so.k[i - 1] <= so.d[i - 1] && k0 > d0;
  const crossDn = so.k[i - 1] >= so.d[i - 1] && k0 < d0;
  add({
    group: "Momentum",
    name: `Stochastic ${k0.toFixed(0)}`,
    dir: crossUp && k0 < 50 ? 1 : crossDn && k0 > 50 ? -1 : 0,
    weight: 0.5,
    detail: crossUp ? `%K crossed above %D${k0 < 20 ? " from oversold" : ""}.` : crossDn ? `%K crossed below %D${k0 > 80 ? " from overbought" : ""}.` : `%K ${k0.toFixed(0)}, %D ${d0.toFixed(0)}: no fresh cross.`,
  });

  // ---- levels (intraday)
  const levels: { label: string; price: number }[] = [];
  if (intraday) {
    const [tc, piv, bcl] = ind.cpr(b);
    const T = tc[i - 1] ?? NaN;
    const B = bcl[i - 1] ?? NaN;
    const P = piv[i - 1] ?? NaN;
    if (Number.isFinite(T)) {
      const width = ((T - B) / P) * 100;
      const cDir: Dir = c > T ? 1 : c < B ? -1 : 0;
      add({
        group: "Levels",
        name: "CPR",
        dir: cDir,
        weight: 1.0,
        detail: `${cDir > 0 ? "Above" : cDir < 0 ? "Below" : "Inside"} the CPR (${fmt(B)} – ${fmt(T)}). Width ${width.toFixed(2)}%: ${width < 0.15 ? "narrow, a trending day is more likely" : width > 0.4 ? "wide, a range day is more likely" : "normal"}.`,
      });
      levels.push({ label: "CPR top", price: T }, { label: "Pivot", price: P }, { label: "CPR bottom", price: B });
    }
    const [pdh, pdl, pdc] = ind.prevDay(b);
    const H = pdh[i - 1];
    const L = pdl[i - 1];
    if (Number.isFinite(H)) {
      add({
        group: "Levels",
        name: "Previous day range",
        dir: c > H ? 1 : c < L ? -1 : 0,
        weight: 0.8,
        detail: c > H ? `Broke above yesterday's high ${fmt(H)}.` : c < L ? `Broke below yesterday's low ${fmt(L)}.` : `Inside yesterday's range (${fmt(L)} – ${fmt(H)}).`,
      });
      levels.push({ label: "Prev day high", price: H }, { label: "Prev day low", price: L }, { label: "Prev close", price: pdc[i - 1] });
    }
    const or = ind.openingRange(b, 15);
    const oh = or.hi[i] ?? or.hi[i - 1];
    const ol = or.lo[i] ?? or.lo[i - 1];
    if (Number.isFinite(oh)) {
      add({
        group: "Levels",
        name: "Opening range breakout (15 min)",
        dir: c > oh ? 1 : c < ol ? -1 : 0,
        weight: 1.0,
        detail: c > oh ? `Trading above the opening range high ${fmt(oh)}.` : c < ol ? `Trading below the opening range low ${fmt(ol)}.` : `Still inside the opening range (${fmt(ol)} – ${fmt(oh)}): no breakout yet.`,
      });
      levels.push({ label: "OR high", price: oh }, { label: "OR low", price: ol });
    }
  }
  for (const s of ind.supportResistance(b.slice(-400), 5, 6)) levels.push({ label: `${s.kind === "R" ? "Resistance" : "Support"} ×${s.touches}`, price: s.price });
  if (lastH) levels.push({ label: "Swing high", price: lastH.price });
  if (lastL) levels.push({ label: "Swing low", price: lastL.price });

  // ---- mean reversion
  const pb = (c - last(bb.lower)) / (last(bb.upper) - last(bb.lower));
  add({
    group: "Mean reversion",
    name: squeeze ? "Bollinger squeeze" : `Bollinger %B ${pb.toFixed(2)}`,
    dir: squeeze ? 0 : pb > 1 ? -1 : pb < 0 ? 1 : 0,
    weight: squeeze ? 0 : 0.8 * revW,
    detail: squeeze
      ? "Bands are the tightest of the last 120 candles: a sharp move usually follows. Trade the breakout's direction."
      : pb > 1
        ? "Closed above the upper band: stretched, a pullback toward the middle band is common."
        : pb < 0
          ? "Closed below the lower band: stretched, a bounce toward the middle band is common."
          : "Inside the bands.",
    evidence: pb > 1 ? evidence(b, (k) => b[k].close > bb.upper[k]) : pb < 0 ? evidence(b, (k) => b[k].close < bb.lower[k]) : undefined,
  });
  if (intraday) {
    const u2 = last(vw.u2);
    const l2 = last(vw.l2);
    if (c > u2 || c < l2)
      add({
        group: "Mean reversion",
        name: "VWAP ±2σ",
        dir: c > u2 ? -1 : 1,
        weight: 0.8 * revW,
        detail: `Beyond the ${c > u2 ? "+" : "−"}2σ band (${fmt(c > u2 ? u2 : l2)}): far from VWAP ${fmt(last(vw.mid))}, a snap back is common.`,
      });
  }

  // ---- candlestick patterns on the last 3 candles
  const pats = ind.patterns(b.slice(-60)).filter((p) => p.time >= b[Math.max(0, n - 3)].time);
  for (const p of pats)
    add({
      group: "Pattern",
      name: p.name,
      dir: p.bull === true ? 1 : p.bull === false ? -1 : 0,
      weight: p.bull === null ? 0 : 0.6,
      detail: `${p.time === b[i].time ? "On the last candle" : "In the last 3 candles"}. ${p.bull === null ? "Indecision: wait for the next candle." : `A ${p.bull ? "bullish" : "bearish"} reversal sign; stronger at support / resistance.`}`,
    });

  // ---- our strategy: the next triggers on its grid
  const scenarios: Scenario[] = [];
  if (strategy && strategy.anchor !== null && strategy.grid > 0) {
    const g = strategy.grid;
    const band = strategy.band;
    const a = strategy.anchor;
    const up = a + Math.floor((c - band - a) / g + 1) * g; // the next level whose +band line is above the close
    const upLine = up + band <= c ? up + g + band : up + band;
    const upLevel = upLine - band;
    const dn = a + Math.ceil((c + band - a) / g - 1) * g;
    const dnLine = dn - band >= c ? dn - g - band : dn - band;
    const dnLevel = dnLine + band;
    const open = strategy.trades.find((t) => t.exit_time === null);
    add({
      group: "Strategy",
      name: strategy.title,
      dir: open ? (open.side === "up" ? 1 : -1) : 0,
      weight: open ? 1.2 : 0,
      detail: open
        ? `Open ${open.side === "up" ? "BUY" : "SELL"} from ${fmt(open.entry_price)}: take-profit ${fmt(open.take_profit)}, stop ${fmt(open.stop)}.`
        : `No open trade. A green close at or above ${fmt(upLine)} buys toward ${fmt(upLevel + g)}; a red close at or below ${fmt(dnLine)} sells toward ${fmt(dnLevel - g)}.`,
    });
    levels.push({ label: "Strategy BUY trigger", price: upLine }, { label: "Strategy SELL trigger", price: dnLine });
    scenarios.push(
      { side: "up", trigger: upLine, triggerLabel: `close ≥ ${fmt(upLine)} (level ${fmt(upLevel)} +${band})`, target: upLevel + g, targetLabel: "next level", stop: upLevel, rr: Math.round(((upLevel + g - upLine) / Math.max(upLine - upLevel, 0.01)) * 10) / 10 },
      { side: "down", trigger: dnLine, triggerLabel: `close ≤ ${fmt(dnLine)} (level ${fmt(dnLevel)} −${band})`, target: dnLevel - g, targetLabel: "next level", stop: dnLevel, rr: Math.round(((dnLine - (dnLevel - g)) / Math.max(dnLevel - dnLine, 0.01)) * 10) / 10 },
    );
  }

  // ---- key levels around price
  const uniq = (xs: { label: string; price: number }[]) => {
    const out: { label: string; price: number }[] = [];
    for (const x of xs.filter((v) => Number.isFinite(v.price)).sort((p, q) => p.price - q.price)) {
      const near = out.find((o) => Math.abs(o.price - x.price) < atr * 0.15);
      if (near) near.label = `${near.label} · ${x.label}`;
      else out.push({ ...x });
    }
    return out;
  };
  const all = uniq(levels);
  const above = all.filter((l) => l.price > c).slice(0, 5).map((l) => ({ ...l, dist: Math.round((l.price - c) * 100) / 100 }));
  const below = all.filter((l) => l.price < c).reverse().slice(0, 5).map((l) => ({ ...l, dist: Math.round((c - l.price) * 100) / 100 }));

  // without a strategy, scenarios come from the nearest levels: a break with ATR-sized risk
  if (!scenarios.length) {
    const r1 = above[0];
    const s1 = below[0];
    if (r1)
      scenarios.push({ side: "up", trigger: r1.price, triggerLabel: `close above ${r1.label} ${fmt(r1.price)}`, target: above[1]?.price ?? r1.price + 2 * atr, targetLabel: above[1]?.label ?? "+2 ATR", stop: r1.price - atr, rr: Math.round((((above[1]?.price ?? r1.price + 2 * atr) - r1.price) / atr) * 10) / 10 });
    if (s1)
      scenarios.push({ side: "down", trigger: s1.price, triggerLabel: `close below ${s1.label} ${fmt(s1.price)}`, target: below[1]?.price ?? s1.price - 2 * atr, targetLabel: below[1]?.label ?? "−2 ATR", stop: s1.price + atr, rr: Math.round(((s1.price - (below[1]?.price ?? s1.price - 2 * atr)) / atr) * 10) / 10 });
  }

  // ---- score
  const total = checks.reduce((s, x) => s + x.weight, 0) || 1;
  const raw = checks.reduce((s, x) => s + x.dir * x.weight, 0);
  const score = Math.round((raw / total) * 100);
  const bias: Advice["bias"] = score >= 45 ? "Strong bullish" : score >= 15 ? "Bullish" : score <= -45 ? "Strong bearish" : score <= -15 ? "Bearish" : "Neutral";
  const agree = checks.filter((x) => x.weight > 0 && x.dir !== 0);
  const share = agree.length ? agree.filter((x) => Math.sign(x.dir) === Math.sign(score)).length / agree.length : 0;
  const confidence: Advice["confidence"] = Math.abs(score) >= 45 && share >= 0.75 ? "High" : Math.abs(score) >= 15 && share >= 0.6 ? "Medium" : "Low";
  const regime: Advice["regime"] = squeeze
    ? { label: "Squeeze", detail: "Volatility is compressed: expect a breakout; wait for its direction." }
    : trending
      ? { label: last(ad.plus) > last(ad.minus) ? "Trending up" : "Trending down", detail: `ADX ${adx.toFixed(0)}: trend readings count more, fading moves counts less.` }
      : { label: "Ranging", detail: `ADX ${adx.toFixed(0)}: no strong trend; mean-reversion readings count more.` };

  const pros = checks.filter((x) => x.weight > 0 && Math.sign(x.dir) === Math.sign(score) && x.dir !== 0).sort((p, q) => q.weight - p.weight).slice(0, 3).map((x) => x.name);
  const watch = scenarios.find((s) => (score >= 0 ? s.side === "up" : s.side === "down")) ?? scenarios[0];
  const headline =
    bias === "Neutral"
      ? `No clear edge: readings are split (score ${score}). ${watch ? `Let price decide: ${scenarios.map((s) => `${s.side === "up" ? "up" : "down"} on a ${s.triggerLabel}`).join(", or ")}.` : ""}`
      : `${bias} (score ${score > 0 ? "+" : ""}${score}, ${confidence.toLowerCase()} confidence): ${pros.join(", ")}.${watch ? ` Next: a ${watch.triggerLabel} targets ${fmt(watch.target)}.` : ""}`;

  return { ok: true, score, bias, confidence, regime, headline, close: c, atr, horizon: HORIZON, checks, above, below, scenarios };
}
