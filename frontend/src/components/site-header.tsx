import { ChartCandlestickIcon } from "lucide-react";
import Link from "next/link";

import { ModeToggle } from "@/components/mode-toggle";
import { Button } from "@/components/ui/button";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
      <div className="mx-auto flex h-14 w-full max-w-[1320px] items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <ChartCandlestickIcon className="size-5" />
          Trend
        </Link>
        <nav className="flex items-center gap-1 text-sm">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/strategy">Strategy replay</Link>
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/rules">Rule book</Link>
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/data">Data</Link>
          </Button>
        </nav>
        <div className="ml-auto">
          <ModeToggle />
        </div>
      </div>
    </header>
  );
}
