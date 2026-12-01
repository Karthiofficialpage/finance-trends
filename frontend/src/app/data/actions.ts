"use server";

import { updateTag } from "next/cache";

import { BARS_TAG, getDataStatus, refreshData } from "@/lib/api";
import type { DataStatus, SyncResult } from "@/lib/types";

export type RefreshOutcome = { ok: true; result: SyncResult; status: DataStatus } | { ok: false; error: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Pull the latest bars from Yahoo, then expire every cached result built from the bars. */
export async function refreshAction(range: { start?: string; end?: string } = {}): Promise<RefreshOutcome> {
  const clean = {
    start: range.start && DATE_RE.test(range.start) ? range.start : undefined,
    end: range.end && DATE_RE.test(range.end) ? range.end : undefined,
  };
  try {
    const result = await refreshData(clean);
    if (result.rows_added > 0) updateTag(BARS_TAG);
    return { ok: true, result, status: await getDataStatus() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "The API isn't reachable." };
  }
}

export async function statusAction(): Promise<DataStatus | null> {
  try {
    return await getDataStatus();
  } catch {
    return null;
  }
}
