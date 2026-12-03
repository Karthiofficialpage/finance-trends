import { ChevronRightIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { price } from "@/lib/format";
import type { OpeningCandle, WorkingDay } from "@/lib/types";
import { cn } from "@/lib/utils";

const COLOR_LABEL = { green: "Green", red: "Red", doji: "Doji" } as const;

function MiniCandle({ c, label, mark }: { c: OpeningCandle; label: string; mark: "low" | "high" | null }) {
  const span = Math.max(c.high - c.low, 1e-9);
  const y = (p: number) => 6 + ((c.high - p) / span) * 88;
  const top = y(Math.max(c.open, c.close));
  const bottom = y(Math.min(c.open, c.close));
  const tone = c.color === "green" ? "var(--up)" : c.color === "red" ? "var(--down)" : "var(--muted-foreground)";
  return (
    <div className="flex flex-col items-center gap-2">
      <svg viewBox="0 0 60 100" className="h-28 w-16" aria-hidden>
        <line x1="30" x2="30" y1={6} y2={94} stroke={tone} strokeWidth="2" />
        <rect x="18" width="24" y={top} height={Math.max(bottom - top, 2)} fill={tone} rx="2" />
        {mark && (
          <line
            x1="0"
            x2="60"
            y1={mark === "low" ? 94 : 6}
            y2={mark === "low" ? 94 : 6}
            stroke="var(--anchor)"
            strokeWidth="3"
          />
        )}
      </svg>
      <div className="flex flex-col items-center text-center">
        <span className="text-xs text-muted-foreground">{label}</span>
        <Badge variant="outline" className="mt-1" style={{ color: tone, borderColor: tone }}>
          {COLOR_LABEL[c.color]}
        </Badge>
      </div>
    </div>
  );
}

export function OpeningCard({ day }: { day: WorkingDay }) {
  const s = day.setup;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Today&apos;s setup</CardTitle>
        <CardDescription>The two opening candles decide the starting line.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {s ? (
          <>
            <div className="flex items-end justify-around">
              <MiniCandle c={s.first} label="09:15 · 1st" mark={s.uses} />
              <ChevronRightIcon className="mb-14 size-4 text-muted-foreground" />
              <MiniCandle c={s.second} label="09:16 · 2nd" mark={null} />
            </div>
            {s.anchor !== null ? (
              <div className="rounded-md border border-anchor/40 bg-anchor/10 p-3 text-sm">
                <div className="text-xs text-muted-foreground">Starting line</div>
                <div className="font-mono text-lg font-semibold tabular-nums">{price(s.anchor)}</div>
                <div className="text-xs text-muted-foreground">
                  1st candle&apos;s {s.uses === "low" ? "Low" : "High"}, because the 2nd candle is {s.second.color}.
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                A doji opening: no starting line, no trades today (S3).
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{day.note}</p>
        )}
      </CardContent>
    </Card>
  );
}

export function StageCard({
  step,
  name,
  summary,
  rules,
  today,
}: {
  step: number;
  name: string;
  summary: string;
  rules: { id: string; title: string; text: string }[];
  today: string[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Badge variant="secondary" className="size-5 rounded-full p-0 tabular-nums">
            {step}
          </Badge>
          {name}
        </CardTitle>
        <CardDescription>{summary}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ol className="flex flex-col gap-3">
          {rules.map((r) => (
            <li key={r.id} className="flex gap-3">
              <Badge variant="secondary" className="h-6 shrink-0 font-mono">
                {r.id}
              </Badge>
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">{r.title}</span>
                <span className="text-sm text-muted-foreground">{r.text}</span>
              </div>
            </li>
          ))}
        </ol>
        {today.length > 0 && (
          <div className="flex flex-col gap-1.5 rounded-md bg-muted/60 p-3">
            <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">On this day</span>
            {today.map((t) => (
              <p key={t} className="text-sm">
                {t}
              </p>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function LevelsCard({ day }: { day: WorkingDay }) {
  if (day.levels.length === 0) return null;
  const rows = [...day.levels].sort((a, b) => b.price - a.price);
  const g = day.params.grid;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Levels and ranges for the day</CardTitle>
        <CardDescription>
          Every level the day&apos;s prices reached, top to bottom. A close outside a level&apos;s range is a real move
          past it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Level</TableHead>
              <TableHead>From the starting line</TableHead>
              <TableHead className="text-right">Range bottom</TableHead>
              <TableHead className="text-right">Range top</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((L) => (
              <TableRow key={L.price} className={cn(L.step === 0 && "bg-anchor/10 font-medium")}>
                <TableCell className="font-mono tabular-nums">{price(L.price)}</TableCell>
                <TableCell>
                  {L.step === 0 ? (
                    <Badge className="bg-anchor text-background">Starting line</Badge>
                  ) : (
                    <span className="font-mono text-muted-foreground tabular-nums">
                      {L.step > 0 ? "+" : "−"}
                      {Math.abs(L.step) * g} pts
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">{price(L.lower)}</TableCell>
                <TableCell className="text-right font-mono tabular-nums">{price(L.upper)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
