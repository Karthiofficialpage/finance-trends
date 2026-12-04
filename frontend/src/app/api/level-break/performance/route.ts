import { ApiError, getLevelBreakPerformance } from "@/lib/api";
import { parseLevelBreakParams } from "@/lib/level-break";
import type { PerformanceView } from "@/lib/types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VIEWS: PerformanceView[] = ["month", "months", "years"];

/** Level Break's month / 12 months / years panel: the toolbar's settings over many days. */
export async function GET(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const day = q.get("day") ?? "";
  const view = q.get("view") as PerformanceView;
  if (!DATE_RE.test(day) || !VIEWS.includes(view)) {
    return Response.json({ detail: "Pass day=YYYY-MM-DD and view=month|months|years." }, { status: 422 });
  }
  try {
    const cost = Number(q.get("cost") ?? 0);
    const params = parseLevelBreakParams((k) => q.get(k));
    const body = await getLevelBreakPerformance(day, view, params, Number.isFinite(cost) ? cost : 0);
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 502;
    const detail = err instanceof Error ? err.message : "The API isn't reachable.";
    return Response.json({ detail }, { status });
  }
}
