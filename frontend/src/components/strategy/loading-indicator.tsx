"use client";

import { useEffect, useSyncExternalStore } from "react";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/**
 * One loading badge for the strategy pages. Controls that reload the page (day picker, rule set and
 * options, Level Break) report while they wait, and a single badge in a fixed corner shows it, so no
 * spinner appears inline and pushes the controls around.
 */
let waiting = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Report `pending` (a transition's flag) to the page's loading badge. */
export function useReportLoading(pending: boolean) {
  useEffect(() => {
    if (!pending) return;
    waiting++;
    emit();
    return () => {
      waiting--;
      emit();
    };
  }, [pending]);
}

/** The badge: fixed at the bottom right, faded in while anything on the page is loading. */
export function LoadingIndicator() {
  const busy = useSyncExternalStore(
    subscribe,
    () => waiting > 0,
    () => false,
  );
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "pointer-events-none fixed right-4 bottom-4 z-50 flex items-center gap-2 rounded-full border bg-background/95 px-3 py-1.5 text-xs text-muted-foreground shadow-md transition-opacity duration-200",
        busy ? "opacity-100" : "opacity-0",
      )}
    >
      <Spinner className="size-3.5" />
      {busy ? "Updating…" : ""}
    </div>
  );
}
