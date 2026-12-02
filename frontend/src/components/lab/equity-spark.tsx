import { cn } from "@/lib/utils";
import type { LabMetrics } from "@/lib/types";

/** Cumulative points month by month, after costs, with the zero line. Pure SVG, no client code. */
export function EquitySpark({ equity, className }: { equity: LabMetrics["equity"]; className?: string }) {
  const W = 240;
  const H = 56;
  const pts = [0, ...equity.map((e) => e.points)];
  const lo = Math.min(0, ...pts);
  const hi = Math.max(0, ...pts);
  const span = hi - lo || 1;
  const x = (i: number) => (i / Math.max(1, pts.length - 1)) * W;
  const y = (v: number) => H - 2 - ((v - lo) / span) * (H - 4);
  const line = pts.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  const first = equity[0]?.month;
  const end = equity[equity.length - 1]?.month;
  return (
    <figure className={cn("flex flex-col gap-1", className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className={cn("h-14 w-full", last >= 0 ? "text-up" : "text-down")}
        role="img"
        aria-label={`Cumulative points after costs${first ? `, ${first} to ${end}` : ""}: ends at ${Math.round(last)}`}
      >
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <polygon points={`0,${y(0)} ${line} ${W},${y(0)}`} fill="currentColor" opacity={0.12} />
        <polyline points={line} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      {first && (
        <figcaption className="flex justify-between font-mono text-[10px] text-muted-foreground">
          <span>{first}</span>
          <span>{end}</span>
        </figcaption>
      )}
    </figure>
  );
}
