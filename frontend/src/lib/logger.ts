/**
 * Central logger for the UI. Every log line, server or browser, goes through here.
 *
 * - On the server it writes one JSON object per line to stdout (frontend/logs/ui.jsonl under the launcher):
 *   {"ts":"2026-11-29T14:31:02.120Z","level":"info","service":"ui","source":"server","logger":"api",
 *    "msg":"GET /strategy/days 200","status":200,"duration_ms":12}
 * - In the browser it batches entries and sends them to POST /api/log, which writes them through the
 *   server side of this same logger with `"source":"browser"`, so browser errors land in the same file.
 *
 * Env (server): LOG_LEVEL=debug|info|warn|error (default info), LOG_FORMAT=json|text (default json).
 */

export type Level = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;
export type LogEntry = {
  ts: string;
  level: Level;
  service: "ui";
  source: "server" | "browser";
  logger: string;
  msg: string;
} & LogFields;

export const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const isServer = typeof window === "undefined";

function minLevel(): Level {
  const v = (isServer ? process.env.LOG_LEVEL : undefined)?.toLowerCase();
  return v && v in LEVELS ? (v as Level) : "info";
}

/** Errors don't survive JSON.stringify; turn them into plain objects. */
export function serializeError(err: unknown): LogFields {
  if (err instanceof Error) {
    const out: LogFields = { type: err.name, message: err.message, stack: err.stack };
    if ("digest" in err && err.digest) out.digest = String(err.digest);
    if (err.cause) out.cause = serializeError(err.cause);
    return out;
  }
  return { message: String(err) };
}

/**
 * Errors Next.js throws on purpose (redirects, not-found, a prerender cancelling pending fetches).
 * They are control flow, not failures, so callers skip logging them.
 */
export function isNextControlFlow(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const digest = "digest" in err ? String(err.digest) : "";
  return (
    err.message.startsWith("During prerendering") ||
    /^(NEXT_|DYNAMIC_SERVER_USAGE|HANGING_PROMISE_REJECTION|BAILOUT_TO_CLIENT)/.test(digest)
  );
}

function normalize(fields: LogFields): LogFields {
  const out: LogFields = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    out[k] = v instanceof Error ? serializeError(v) : v;
  }
  return out;
}

// ------------------------------------------------------------------ server sink

/** Write one entry to stdout. Used by the server logger and by the /api/log route for browser entries. */
export function writeEntry(entry: LogEntry): void {
  if (LEVELS[entry.level] < LEVELS[minLevel()]) return;
  let line: string;
  if (process.env.LOG_FORMAT === "text") {
    const { ts, level, logger, msg, source, ...rest }: LogFields = entry;
    delete rest.service;
    const extra = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : "";
    line = `${String(ts)} ${String(level).toUpperCase()} ${String(source)}:${String(logger)}: ${String(msg)}${extra}`;
  } else {
    line = JSON.stringify(entry);
  }
  const stdout = globalThis.process?.stdout;
  if (stdout?.write) stdout.write(`${line}\n`);
  else console.log(line);
}

// ------------------------------------------------------------------ browser sink

const queue: LogEntry[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function flush(): void {
  timer = undefined;
  if (!queue.length) return;
  const body = JSON.stringify(queue.splice(0, queue.length));
  const blob = new Blob([body], { type: "application/json" });
  if (!navigator.sendBeacon?.("/api/log", blob)) {
    void fetch("/api/log", { method: "POST", body, keepalive: true, headers: { "Content-Type": "application/json" } }).catch(
      () => {},
    );
  }
}

function sendBrowser(entry: LogEntry): void {
  const consoleFn = entry.level === "debug" ? console.debug : console[entry.level];
  consoleFn(`[${entry.logger}] ${entry.msg}`, entry);
  if (entry.level === "debug") return; // stays in devtools only
  queue.push(entry);
  if (queue.length >= 20) flush();
  else timer ??= setTimeout(flush, 1000);
}

if (!isServer) {
  addEventListener("pagehide", flush);
}

// ------------------------------------------------------------------ public API

export type Logger = Record<Level, (msg: string, fields?: LogFields) => void>;

export function createLogger(name: string): Logger {
  const emit = (level: Level) => (msg: string, fields: LogFields = {}) => {
    const entry: LogEntry = {
      ts: new Date().toISOString(),
      level,
      service: "ui",
      source: isServer ? "server" : "browser",
      logger: name,
      msg,
      ...normalize(fields),
    };
    if (isServer) writeEntry(entry);
    else sendBrowser(entry);
  };
  return { debug: emit("debug"), info: emit("info"), warn: emit("warn"), error: emit("error") };
}
