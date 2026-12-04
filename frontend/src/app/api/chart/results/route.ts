import { ApiError, getMonth, getRuleBook, getWorkingPerformance } from "@/lib/api";
import { type OptsParams, parseOpts } from "@/lib/strategy-url";
import type { Candles } from "@/lib/types";
import { WORKING_DEFAULTS, parseCandles } from "@/lib/working";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const OPT_KEYS = ["x5", "near", "watch", "fvg", "fw", "trend", "win", "maxn", "conf", "rearm", "qx", "cx", "lf", "cb", "zc", "ws", "ml", "scalp"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type ResultRow = {
  key: string;
  label: string;
  trades: number;
  wins: number;
  losses: number;
  points: number;
  win_rate: number | null;
  cumulative: number;
};
export type Results = { title: string; rows: ResultRow[]; total: ResultRow };

function finish(title: string, rows: Omit<ResultRow, "cumulative" | "win_rate">[]): Results {
  let run = 0;
  const out = rows.map((r) => {
    run = Math.round((run + r.points) * 100) / 100;
    return { ...r, points: Math.round(r.points * 100) / 100, win_rate: r.trades ? r.wins / r.trades : null, cumulative: run };
  });
  const t = out.reduce((a, r) => ({ trades: a.trades + r.trades, wins: a.wins + r.wins, losses: a.losses + r.losses, points: a.points + r.points }), { trades: 0, wins: 0, losses: 0, points: 0 });
  return {
    title,
    rows: out,
    total: { key: "total", label: "Total", ...t, points: Math.round(t.points * 100) / 100, win_rate: t.trades ? t.wins / t.trades : null, cumulative: run },
  };
}

/**
 * The chart page's results under the chart: every day of a month, or every month of a year (January to
 * the chosen month), for the strategy on the chart (a rule set with its options, or the Working Strategy).
 */
export async function GET(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const day = q.get("day") ?? "";
  const period = q.get("period") === "year" ? "year" : "month";
  if (!DATE_RE.test(day)) return Response.json({ detail: "Pass day=YYYY-MM-DD." }, { status: 422 });
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  try {
    if (q.get("mode") === "working") {
      const candles: Candles = parseCandles(q.get("candles"));
      const p = { ...WORKING_DEFAULTS, candles };
      const perf = await getWorkingPerformance(day, period === "month" ? "month" : "months", p, 0);
      const rows = perf.rows
        .filter((r) => period === "month" || r.key.startsWith(String(year)))
        .map((r) => ({ key: r.key, label: period === "month" ? r.label : MONTHS[Number(r.key.slice(5, 7)) - 1], trades: r.trades, wins: r.wins, losses: r.stops, points: r.points }));
      return Response.json(finish(period === "month" ? perf.title : `${year}`, rows), { headers: { "Cache-Control": "no-store" } });
    }
    const params: OptsParams = {};
    for (const k of OPT_KEYS) {
      const v = q.get(k);
      if (v !== null) params[k] = v;
    }
    const opts = parseOpts(params);
    const book = await getRuleBook();
    const ruleset = book.rulesets.some((r) => r.id === q.get("rules")) ? q.get("rules")! : book.default_ruleset;
    const months = period === "month" ? [month] : Array.from({ length: month }, (_, k) => k + 1);
    const got = await Promise.all(
      months.map((m) => getMonth(`${year}-${String(m).padStart(2, "0")}`, ruleset, opts, book.engine).catch((e: unknown) => (e instanceof ApiError && e.status === 404 ? null : Promise.reject(e)))),
    );
    if (period === "month") {
      const ms = got[0];
      const rows = (ms?.days ?? []).map((d) => ({
        key: d.date,
        label: new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" }),
        trades: d.trades,
        wins: d.right,
        losses: d.wrong,
        points: d.net_points,
      }));
      return Response.json(finish(`${MONTHS[month - 1]} ${year}`, rows), { headers: { "Cache-Control": "no-store" } });
    }
    const rows = got.flatMap((ms, k) =>
      ms && ms.days.length
        ? [{ key: `${year}-${String(months[k]).padStart(2, "0")}`, label: MONTHS[months[k] - 1], trades: ms.trades, wins: ms.right, losses: ms.wrong, points: ms.days.reduce((a, d) => a + d.net_points, 0) }]
        : [],
    );
    return Response.json(finish(`${year}`, rows), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 502;
    const detail = err instanceof Error ? err.message : "The API isn't reachable.";
    return Response.json({ detail }, { status });
  }
}
