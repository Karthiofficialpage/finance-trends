import { ApiError, getWorkingDay, getWorkingRules } from "@/lib/api";
import { parseWorkingParams } from "@/lib/working";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The Working Strategy page calls this as the toolbar changes: one day plus the rules with those numbers. */
export async function GET(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const day = q.get("day") ?? "";
  if (!DATE_RE.test(day)) return Response.json({ detail: "Pass day=YYYY-MM-DD." }, { status: 422 });
  const params = parseWorkingParams((k) => q.get(k));
  try {
    const [detail, rules] = await Promise.all([getWorkingDay(day, params), getWorkingRules(params)]);
    return Response.json({ day: detail, rules }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 502;
    const detail = err instanceof Error ? err.message : "The API isn't reachable.";
    return Response.json({ detail }, { status });
  }
}
