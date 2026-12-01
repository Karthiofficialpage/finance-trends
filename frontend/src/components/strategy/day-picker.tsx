"use client";

import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, ShuffleIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Calendar } from "@/components/ui/calendar";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dayLabel } from "@/lib/format";
import { type NearMiss, strategyHref } from "@/lib/strategy-url";

type Props = {
  ruleset: string;
  nearMiss: NearMiss;
  current: string;
  days: string[];
  prev: string | null;
  next: string | null;
  samples: string[];
};

const toDate = (d: string) => new Date(`${d}T00:00:00`);
const toKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function DayPicker({ ruleset, nearMiss, current, days, prev, next, samples }: Props) {
  const href = (d: string) => strategyHref(d, ruleset, nearMiss);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const trading = useMemo(() => new Set(days), [days]);
  const go = (d: string) => start(() => router.push(href(d)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, select, textarea, [role=dialog]")) return;
      if (e.key === "ArrowLeft" && prev) start(() => router.push(href(prev)));
      if (e.key === "ArrowRight" && next) start(() => router.push(href(next)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prev, next, router, ruleset, nearMiss]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <ButtonGroup>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" size="icon" asChild={!!prev} disabled={!prev} aria-label="Previous trading day">
                {prev ? (
                  <Link href={href(prev)}>
                    <ChevronLeftIcon />
                  </Link>
                ) : (
                  <ChevronLeftIcon />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Previous day <Kbd>←</Kbd>
            </TooltipContent>
          </Tooltip>

          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" className="min-w-52 justify-start font-normal tabular-nums">
                <CalendarIcon />
                {dayLabel(current, { year: "numeric" })}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                captionLayout="dropdown"
                selected={toDate(current)}
                defaultMonth={toDate(current)}
                startMonth={toDate(days[0])}
                endMonth={toDate(days[days.length - 1])}
                disabled={(d) => !trading.has(toKey(d))}
                onSelect={(d) => {
                  if (!d) return;
                  setOpen(false);
                  go(toKey(d));
                }}
              />
            </PopoverContent>
          </Popover>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" size="icon" asChild={!!next} disabled={!next} aria-label="Next trading day">
                {next ? (
                  <Link href={href(next)}>
                    <ChevronRightIcon />
                  </Link>
                ) : (
                  <ChevronRightIcon />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Next day <Kbd>→</Kbd>
            </TooltipContent>
          </Tooltip>
        </ButtonGroup>

        <Button variant="outline" onClick={() => go(days[Math.floor(Math.random() * days.length)])}>
          <ShuffleIcon />
          Random day
        </Button>
        {pending && <Spinner className="text-muted-foreground" />}
      </div>

      {samples.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Samples</span>
          {samples.map((d) => (
            <Badge key={d} variant={d === current ? "default" : "outline"} asChild>
              <Link href={href(d)} aria-current={d === current ? "page" : undefined}>
                {dayLabel(d, { year: "numeric" })}
              </Link>
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
