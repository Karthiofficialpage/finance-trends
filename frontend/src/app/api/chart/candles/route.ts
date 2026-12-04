import { ApiError, getChartCandles } from "@/lib/api";

const KEYS = ["tf", "candles", "before", "after", "limit"];

/** The chart page pages through candles with this (the API URL stays on the server). */
export async function GET(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const out = new URLSearchParams();
  for (const k of KEYS) {
    const v = q.get(k);
    if (v) out.set(k, v);
  }
  try {
    return Response.json(await getChartCandles(out.toString()), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 502;
    const detail = err instanceof Error ? err.message : "The API isn't reachable.";
    return Response.json({ detail }, { status });
  }
}
