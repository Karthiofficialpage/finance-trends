import { type LogEntry, LEVELS, type Level, writeEntry } from "@/lib/logger";

const MAX_BODY = 64 * 1024;
const MAX_ENTRIES = 50;
const MAX_MSG = 2000;

/** Receives batched browser log entries (from `createLogger` in the browser) and writes them to the UI log. */
export async function POST(request: Request): Promise<Response> {
  const text = await request.text();
  if (text.length > MAX_BODY) return new Response(null, { status: 413 });

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const entries = (Array.isArray(body) ? body : [body]).slice(0, MAX_ENTRIES);
  const userAgent = request.headers.get("user-agent") ?? undefined;

  for (const raw of entries) {
    if (typeof raw !== "object" || raw === null) continue;
    const { ts, level, logger, msg, ...fields } = raw as Record<string, unknown>;
    delete fields.service;
    delete fields.source;
    const entry: LogEntry = {
      ts: new Date().toISOString(),
      level: typeof level === "string" && level in LEVELS ? (level as Level) : "info",
      service: "ui",
      source: "browser",
      logger: typeof logger === "string" ? logger.slice(0, 100) : "browser",
      msg: String(msg ?? "").slice(0, MAX_MSG),
      ...fields,
      client_ts: typeof ts === "string" ? ts : undefined,
      user_agent: userAgent,
    };
    writeEntry(JSON.parse(JSON.stringify(entry)) as LogEntry); // drops undefined fields
  }
  return new Response(null, { status: 204 });
}
