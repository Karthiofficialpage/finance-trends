"use client";

import {
  CalendarClockIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CloudDownloadIcon,
  FileUpIcon,
  HistoryIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { refreshAction, statusAction } from "@/app/data/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { dayLabel } from "@/lib/format";
import type { DataStatus, SyncResult } from "@/lib/types";

const POLL_MS = 10_000;

/** "2026-11-30 15:29:00" -> "Mon 30 Nov 2026, 15:29" */
function stamp(s: string | null): string {
  if (!s) return "—";
  const [d, t] = s.split(" ");
  return t ? `${dayLabel(d, { year: "numeric" })}, ${t.slice(0, 5)}` : dayLabel(d, { year: "numeric" });
}

const day = (d: string) => dayLabel(d, { year: "numeric" });

const TRIGGER: Record<SyncResult["trigger"], string> = {
  manual: "Pulled from this page",
  auto: "Daily auto-update",
  startup: "Catch-up on startup",
  upload: "CSV upload",
};

function announce(result: SyncResult) {
  if (!result.ok) toast.error(result.message);
  else if (result.rows_added > 0) toast.success(result.message);
  else toast.info(result.message);
}

export function DataPanel({ initial }: { initial: DataStatus }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [pulling, startPull] = useTransition();
  const [uploading, setUploading] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = pulling || uploading || status.running;

  // keep the card live: an automatic update can start while the page is open
  useEffect(() => {
    const id = setInterval(async () => {
      if (document.hidden) return;
      const next = await statusAction();
      if (next) setStatus(next);
    }, POLL_MS);
    return () => clearInterval(id);
  }, []);

  const pull = (range: { start?: string; end?: string } = {}) =>
    startPull(async () => {
      setStatus((s) => ({ ...s, running: true }));
      const out = await refreshAction(range);
      if (!out.ok) {
        toast.error(out.error);
        const next = await statusAction();
        if (next) setStatus(next);
        return;
      }
      setStatus(out.status);
      announce(out.result);
      if (out.result.rows_added > 0) router.refresh();
    });

  const upload = async () => {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const res = await fetch("/api/data/upload", { method: "POST", body: file });
      const body = (await res.json()) as SyncResult | { detail: string };
      if (!res.ok || !("ok" in body)) toast.error("detail" in body ? body.detail : "Upload failed.");
      else {
        announce(body);
        if (body.rows_added > 0) router.refresh();
      }
      if (fileRef.current) fileRef.current.value = "";
      const next = await statusAction();
      if (next) setStatus(next);
    } catch {
      toast.error("Upload failed: the app isn't reachable.");
    } finally {
      setUploading(false);
    }
  };

  const last = status.last_sync;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Source file</CardTitle>
          <CardDescription className="break-all font-mono text-xs">{status.source_path}</CardDescription>
          <CardAction>
            {status.running ? (
              <Badge variant="outline" className="gap-1.5">
                <Spinner className="size-3" /> Updating
              </Badge>
            ) : status.up_to_date ? (
              <Badge variant="outline" className="gap-1.5">
                <span className="size-1.5 rounded-full bg-up" aria-hidden /> Up to date
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1.5">
                <span className="size-1.5 rounded-full bg-level" aria-hidden /> Behind
              </Badge>
            )}
          </CardAction>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-4">
            <Stat label="First bar" value={stamp(status.first_bar)} />
            <Stat label="Last bar" value={stamp(status.last_bar)} />
            <Stat label="Latest closed session" value={day(status.expected_day)} />
            <Stat label="Size" value={status.exists ? `${status.size_mb} MB` : "Not created yet"} />
          </dl>
        </CardContent>
        <CardFooter className="flex flex-wrap items-center gap-3">
          <Button onClick={() => pull()} disabled={busy}>
            {pulling ? <Spinner /> : <CloudDownloadIcon />}
            {pulling ? "Pulling from Yahoo…" : "Pull latest data"}
          </Button>
          <span className="text-xs text-muted-foreground">
            Fetches from the last bar to now. During market hours it adds the minutes closed so far.
          </span>
        </CardFooter>
      </Card>

      {status.investing && (
        <Card>
          <CardHeader>
            <CardTitle>Investing.com 5-minute candles</CardTitle>
            <CardDescription className="break-all">
              Sent by the Trend extension from an Investing.com Nifty 50 chart (5m), saved one CSV a day in{" "}
              <span className="font-mono text-xs">{status.investing.folder}</span>. The Chart and the Working Strategy
              use them with Candles: 5 min (over the history) or 5 min · sent (only these).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 text-sm sm:grid-cols-4">
              <Stat label="Candles" value={status.investing.rows.toLocaleString()} />
              <Stat label="Days" value={status.investing.days.toLocaleString()} />
              <Stat
                label="Range"
                value={status.investing.first_day ? `${day(status.investing.first_day)} – ${day(status.investing.last_day!)}` : "None sent yet"}
              />
              <Stat label="Last send" value={status.investing.last_ingest ? stamp(status.investing.last_ingest) : "–"} />
            </dl>
          </CardContent>
        </Card>
      )}

      {status.unreachable_gap && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>
            {day(status.unreachable_gap.from)} – {day(status.unreachable_gap.to)} can&apos;t be pulled
          </AlertTitle>
          <AlertDescription>
            Yahoo only keeps the last ~30 days of one-minute bars (from {day(status.yahoo_from)}). Pulling adds those
            days, leaving this range missing. To fill it, upload a CSV that covers it below.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarClockIcon className="size-4" /> Daily auto-update
            </CardTitle>
            <CardDescription>
              {status.auto_sync
                ? `Every weekday at ${status.auto_sync_time} IST while the app is running, plus a catch-up when it starts if the file is behind.`
                : "Off. Set APP_AUTO_SYNC=true in backend/.env and restart to pull every weekday after the close."}
            </CardDescription>
            <CardAction>
              <Badge variant={status.auto_sync ? "outline" : "secondary"}>{status.auto_sync ? "On" : "Off"}</Badge>
            </CardAction>
          </CardHeader>
          {status.auto_sync && status.next_auto && (
            <CardContent className="text-sm">
              Next run: <span className="font-medium">{stamp(status.next_auto)}</span>
            </CardContent>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HistoryIcon className="size-4" /> Last update
            </CardTitle>
            {last ? (
              <CardDescription>
                {TRIGGER[last.trigger]} · {stamp(last.finished)} IST
              </CardDescription>
            ) : (
              <CardDescription>No update has run yet.</CardDescription>
            )}
            {last && (
              <CardAction>
                {last.ok ? (
                  <CircleCheckIcon className="size-4 text-up" aria-label="Succeeded" />
                ) : (
                  <CircleAlertIcon className="size-4 text-down" aria-label="Failed" />
                )}
              </CardAction>
            )}
          </CardHeader>
          {last && (
            <CardContent className="flex flex-col gap-2 text-sm">
              <p>{last.message}</p>
              {last.days_added.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {last.days_added.map((d) => (
                    <Badge key={d} variant="secondary" className="font-mono">
                      {d}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          )}
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Pull a date range</CardTitle>
            <CardDescription>
              Re-fetch specific days from Yahoo (only the last ~30 days, from {day(status.yahoo_from)}). Days already
              in the file are kept as they are; only missing minutes are added.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="start">From</Label>
              <Input id="start" type="date" value={start} min={status.yahoo_from} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="end">To</Label>
              <Input id="end" type="date" value={end} min={start || status.yahoo_from} onChange={(e) => setEnd(e.target.value)} />
            </div>
          </CardContent>
          <CardFooter>
            <Button variant="outline" disabled={busy || !start} onClick={() => pull({ start, end: end || undefined })}>
              {pulling ? <Spinner /> : <CloudDownloadIcon />} Pull range
            </Button>
          </CardFooter>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Upload a CSV</CardTitle>
            <CardDescription>
              Merge any one-minute export (columns <code className="font-mono">date,open,high,low,close</code>, IST
              times) into the source file, for example to fill a range Yahoo no longer has.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Input ref={fileRef} type="file" accept=".csv,text/csv" aria-label="CSV file" disabled={busy} />
          </CardContent>
          <CardFooter>
            <Button variant="outline" disabled={busy} onClick={upload}>
              {uploading ? <Spinner /> : <FileUpIcon />} {uploading ? "Merging…" : "Upload and merge"}
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}
