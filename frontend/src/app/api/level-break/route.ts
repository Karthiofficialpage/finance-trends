import { ApiError, getLevelBreakDay, getLevelBreakRules } from "@/lib/api";
import { parseLevelBreakParams } from "@/lib/level-break";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The Level Break page calls this as the toolbar changes: one day plus the rules with those numbers. */
export async function GET(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const day = q.get("day") ?? "";
  if (!DATE_RE.test(day)) return Response.json({ detail: "Pass day=YYYY-MM-DD." }, { status: 422 });
  const params = parseLevelBreakParams((k) => q.get(k));
  try {
    const [detail, rules] = await Promise.all([getLevelBreakDay(day, params), getLevelBreakRules(params)]);
    return Response.json({ day: detail, rules }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 502;
    const detail = err instanceof Error ? err.message : "The API isn't reachable.";
    return Response.json({ detail }, { status });
  }
}
