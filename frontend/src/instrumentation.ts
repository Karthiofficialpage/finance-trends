import type { Instrumentation } from "next";

import { createLogger, isNextControlFlow } from "@/lib/logger";

const log = createLogger("next");

export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  log.info("UI server started", { node: process.version, env: process.env.NODE_ENV, api_url: process.env.API_URL });
}

/** Server-side render, route and action errors, one structured line each. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (isNextControlFlow(err)) return;
  log.error(`${request.method} ${request.path} failed`, {
    method: request.method,
    path: request.path,
    route: context.routePath,
    route_type: context.routeType,
    error: err,
  });
};
