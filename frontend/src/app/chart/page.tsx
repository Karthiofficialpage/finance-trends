import type { Metadata } from "next";

import { ProChart } from "@/components/chart/pro-chart";

export const metadata: Metadata = { title: "Chart · Trend" };

/** The full chart: every timeframe of the history, indicators, drawings, insights and the strategy. */
export default function ChartPage() {
  return (
    <main className="mx-auto flex w-full max-w-[1800px] flex-col px-2 py-2 sm:px-3">
      <h1 className="sr-only">NIFTY 50 chart</h1>
      <ProChart />
    </main>
  );
}
