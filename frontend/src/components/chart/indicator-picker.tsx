"use client";

import { ActivityIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { CATALOG, DEF, type Instance, label, newInstance } from "@/lib/chart/catalog";
import { cn } from "@/lib/utils";

const GROUPS = ["Trend", "Bands & channels", "Oscillators", "Volume", "Levels & patterns"] as const;

type Props = { indicators: Instance[]; onChange: (next: Instance[]) => void };

/** "Indicators" button: add from the catalog, change each one's settings and color, remove it. */
export function IndicatorPicker({ indicators, onChange }: Props) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return CATALOG.filter((d) => !t || d.name.toLowerCase().includes(t) || d.short.toLowerCase().includes(t));
  }, [q]);

  const setParam = (uid: string, key: string, v: number | string) =>
    onChange(indicators.map((i) => (i.uid === uid ? { ...i, params: { ...i.params, [key]: v } } : i)));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          <ActivityIcon />
          Indicators
          {indicators.length > 0 && <span className="rounded bg-muted px-1 text-xs">{indicators.length}</span>}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Indicators</DialogTitle>
          <DialogDescription>Computed on the candles loaded in the chart. Add any one more than once with other settings.</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 gap-4 md:grid-cols-[1fr_1.1fr]">
          <div className="flex min-h-0 flex-col gap-2">
            <label className="flex items-center gap-2 rounded-md border px-2">
              <SearchIcon className="size-4 text-muted-foreground" />
              <input
                className="h-8 flex-1 bg-transparent text-sm outline-none"
                placeholder="Search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search indicators"
              />
            </label>
            <div className="max-h-[55vh] overflow-y-auto pr-1">
              {GROUPS.map((g) => {
                const items = list.filter((d) => d.group === g);
                if (!items.length) return null;
                return (
                  <div key={g} className="mb-2">
                    <div className="px-1 py-1 text-xs font-medium text-muted-foreground uppercase">{g}</div>
                    {items.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                        onClick={() => onChange([...indicators, newInstance(d.id)])}
                      >
                        <PlusIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                        <span>
                          <span className="text-sm">{d.name}</span>
                          {d.pane && <span className="ml-1.5 rounded bg-muted px-1 text-[10px] text-muted-foreground">own pane</span>}
                          <span className="block text-xs text-muted-foreground">{d.about}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="flex min-h-0 flex-col gap-2">
            <div className="px-1 text-xs font-medium text-muted-foreground uppercase">On the chart ({indicators.length})</div>
            <div className="max-h-[60vh] overflow-y-auto pr-1">
              {indicators.length === 0 && <p className="px-1 text-sm text-muted-foreground">None yet. Pick one on the left.</p>}
              {indicators.map((inst) => {
                const d = DEF[inst.id];
                return (
                  <div key={inst.uid} className={cn("mb-2 rounded-md border p-2", inst.hidden && "opacity-60")}>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={inst.color}
                        onChange={(e) => onChange(indicators.map((i) => (i.uid === inst.uid ? { ...i, color: e.target.value } : i)))}
                        className="size-5 cursor-pointer rounded border-0 bg-transparent p-0"
                        aria-label={`${label(inst)} color`}
                      />
                      <span className="text-sm font-medium">{label(inst)}</span>
                      <label className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={!inst.hidden}
                          onChange={() => onChange(indicators.map((i) => (i.uid === inst.uid ? { ...i, hidden: !i.hidden } : i)))}
                        />
                        Show
                      </label>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        onClick={() => onChange(indicators.filter((i) => i.uid !== inst.uid))}
                        aria-label={`Remove ${label(inst)}`}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                    {d.params.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {d.params.map((p) => (
                          <label key={p.key} className="flex items-center gap-1 text-xs text-muted-foreground">
                            {p.label}
                            {p.options ? (
                              <select
                                className="h-6 rounded border bg-background px-1 text-foreground"
                                value={String(inst.params[p.key])}
                                onChange={(e) => setParam(inst.uid, p.key, e.target.value)}
                              >
                                {p.options.map((o) => (
                                  <option key={o} value={o}>
                                    {o}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="number"
                                className="h-6 w-16 rounded border bg-background px-1 text-foreground"
                                min={p.min}
                                max={p.max}
                                step={p.step}
                                value={Number(inst.params[p.key])}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v > 0) setParam(inst.uid, p.key, v);
                                }}
                              />
                            )}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
