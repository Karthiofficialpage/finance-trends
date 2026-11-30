import { createLogger } from "@/lib/logger";

/** Browser errors and navigations go through the central logger, which ships them to the UI log. */
const log = createLogger("browser");

try {
  window.addEventListener("error", (event) => {
    log.error(event.message || "Uncaught error", {
      error: event.error,
      file: event.filename,
      line: event.lineno,
      column: event.colno,
      url: location.href,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    log.error("Unhandled promise rejection", { error: event.reason, url: location.href });
  });
} catch {
  // logging must never break the app
}

export function onRouterTransitionStart(url: string, navigationType: "push" | "replace" | "traverse") {
  log.info(`navigate ${url}`, { url, navigation_type: navigationType });
}
