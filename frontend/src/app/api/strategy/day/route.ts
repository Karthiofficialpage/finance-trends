import { ApiError, getDay, getRuleBook } from "@/lib/api";
import { type OptsParams, parseOpts } from "@/lib/strategy-url";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const OPT_KEYS = ["x5", "near", "watch", "fvg", "fw", "trend", "win", "maxn", "conf", "rearm", "qx", "cx", "lf", "cb", "zc", "ws", "ml", "scalp"] as const;

/**
 * The chart page's rule-set strategy: one day replayed with a rule set and the same options as the
 * Strategy replay page (its URL params), plus the rule sets to pick from.
 */
export async function GET(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const day = q.get("day") ?? "";
  if (!DATE_RE.test(day)) return Response.json({ detail: "Pass day=YYYY-MM-DD." }, { status: 422 });
  const params: OptsParams = {};
  for (const k of OPT_KEYS) {
    const v = q.get(k);
    if (v !== null) params[k] = v;
  }
  const opts = parseOpts(params);
  try {
    const book = await getRuleBook();
    const ruleset = book.rulesets.some((r) => r.id === q.get("rules")) ? q.get("rules")! : book.default_ruleset;
    const detail = await getDay(day, ruleset, opts, book.engine);
    return Response.json(
      { detail, rulesets: book.rulesets.map((r) => ({ id: r.id, name: r.name, zones: r.tracks_zones })), default_ruleset: book.default_ruleset },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 502;
    const detail = err instanceof Error ? err.message : "The API isn't reachable.";
    return Response.json({ detail }, { status });
  }
}
