"use client";

import {
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  MagnetIcon,
  MinusIcon,
  MousePointer2Icon,
  MoveUpRightIcon,
  RulerIcon,
  SeparatorVerticalIcon,
  SquareIcon,
  TextIcon,
  Trash2Icon,
  TrendingUpIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { type Tool, TOOLS } from "@/lib/chart/drawings";
import { cn } from "@/lib/utils";

const ICONS: Record<Tool, React.ComponentType<{ className?: string }>> = {
  cursor: MousePointer2Icon,
  trend: TrendingUpIcon,
  ray: MoveUpRightIcon,
  extended: ArrowUpRightIcon,
  hline: MinusIcon,
  hray: ArrowDownRightIcon,
  vline: SeparatorVerticalIcon,
  rect: SquareIcon,
  fib: FibIcon,
  measure: RulerIcon,
  long: LongIcon,
  short: ShortIcon,
  text: TextIcon,
};

function FibIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" {...props}>
      <path d="M3 5h18M3 10h18M3 14h18M3 19h18" />
      <path d="M5 19 19 5" strokeDasharray="2 3" />
    </svg>
  );
}
function LongIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} {...props}>
      <rect x="4" y="4" width="16" height="8" fill="currentColor" fillOpacity={0.25} />
      <rect x="4" y="12" width="16" height="8" />
    </svg>
  );
}
function ShortIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} {...props}>
      <rect x="4" y="4" width="16" height="8" />
      <rect x="4" y="12" width="16" height="8" fill="currentColor" fillOpacity={0.25} />
    </svg>
  );
}

type Props = {
  tool: Tool;
  onTool: (t: Tool) => void;
  magnet: boolean;
  onMagnet: () => void;
  color: string;
  colors: string[];
  onColor: (c: string) => void;
  count: number;
  onClear: () => void;
  hidden: boolean;
};

/** The left-hand drawing toolbar: pick a tool, then click on the chart. */
export function DrawingRail({ tool, onTool, magnet, onMagnet, color, colors, onColor, count, onClear }: Props) {
  const btn = (active: boolean) => cn("text-muted-foreground [&_svg]:size-4", active && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary");
  const all: { id: Tool; label: string }[] = [{ id: "cursor", label: "Cursor (Esc)" }, ...TOOLS];
  return (
    <div className="flex w-10 shrink-0 flex-col items-center gap-0.5 rounded-xl bg-card ring-1 ring-foreground/10 py-1.5" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
      {all.map((t) => {
        const Icon = ICONS[t.id];
        return (
          <Button key={t.id} size="icon-sm" variant="ghost" className={btn(tool === t.id)} onClick={() => onTool(t.id)} title={t.label} aria-label={t.label} aria-pressed={tool === t.id}>
            <Icon />
          </Button>
        );
      })}
      <Separator className="my-1 w-6!" />
      <Button size="icon-sm" variant="ghost" className={btn(magnet)} onClick={onMagnet} title="Magnet: snap to open / high / low / close" aria-label="Magnet" aria-pressed={magnet}>
        <MagnetIcon />
      </Button>
      <div className="my-1 flex flex-col items-center gap-1">
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            className={cn("size-4 rounded-full border-2", c === color ? "border-foreground" : "border-transparent")}
            style={{ background: c }}
            onClick={() => onColor(c)}
            aria-label={`Drawing color ${c}`}
            aria-pressed={c === color}
          />
        ))}
      </div>
      <Separator className="my-1 w-6!" />
      <Button size="icon-sm" variant="ghost" className={btn(false)} onClick={onClear} disabled={!count} title={`Remove all drawings (${count})`} aria-label="Remove all drawings">
        <Trash2Icon />
      </Button>
    </div>
  );
}
