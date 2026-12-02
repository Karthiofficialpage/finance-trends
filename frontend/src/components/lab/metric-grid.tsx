import { cn } from "@/lib/utils";
import { signed, tone } from "@/lib/format";
import type { LabMetrics } from "@/lib/types";

const n1 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
const n0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** Win rate at or above 50% reads as good, below as bad. */
const rateTone = (pct: number, good = 50) => (pct >= good ? "text-up" : "text-down");

/** The headline numbers for one strategy: what the lab is asked to find (win rate, daily, points, few entries). */
export function MetricGrid({ m, className }: { m: LabMetrics; className?: string }) {
  const items: { label: string; value: React.ReactNode; sub: string }[] = [
    {
      label: "Win rate",
      value: <span className={rateTone(m.win_rate)}>{n1.format(m.win_rate)}%</span>,
      sub: `avg win ${signed(m.avg_win)} · loss ${signed(m.avg_loss)}`,
    },
    {
      label: "Pts per trade",
      value: <span className={tone(m.per_trade)}>{signed(m.per_trade)}</span>,
      sub: `${n0.format(m.trades)} trades`,
    },
    {
      label: "Trades a day",
      value: n1.format(m.trades_per_day),
      sub: `trades on ${n0.format(m.active_days)}% of days`,
    },
    {
      label: "Green days",
      value: <span className={rateTone(m.green_days)}>{n0.format(m.green_days)}%</span>,
      sub: `months ${n0.format(m.green_months)}% · years ${m.years_up}/${m.years}`,
    },
    {
      label: "Net points",
      value: <span className={tone(m.net_points)}>{signed(m.net_points).replace(/\.\d+$/, "")}</span>,
      sub: `worst drop ${n0.format(m.max_drawdown)} pts`,
    },
  ];
  return (
    <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3", className)}>
      {items.map((x) => (
        <div key={x.label} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{x.label}</dt>
          <dd className="font-mono text-lg leading-tight font-semibold tabular-nums">{x.value}</dd>
          <dd className="text-xs text-muted-foreground">{x.sub}</dd>
        </div>
      ))}
    </dl>
  );
}
