import { ArrowRightIcon, CircleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { getRuleBook } from "@/lib/api";
import { dayLabel } from "@/lib/format";
import type { RuleBook } from "@/lib/types";

export const metadata: Metadata = { title: "Rule book · Trend" };

export default function RulesPage() {
  return (
    <main className="mx-auto flex w-full max-w-[1100px] flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Rule book</h1>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Every rule the strategy follows, grouped by stage. Each rule has an ID; the replay uses it to explain why a
          signal was skipped. Rule sets let you replay old and new rules on the same data.
        </p>
      </div>
      <Suspense fallback={<RulesSkeleton />}>
        <Book />
      </Suspense>
    </main>
  );
}

async function Book() {
  let book: RuleBook;
  try {
    book = await getRuleBook();
  } catch {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>The API isn&apos;t reachable</AlertTitle>
        <AlertDescription>
          Start it with <code className="font-mono">make dev-api</code>, then reload this page.
        </AlertDescription>
      </Alert>
    );
  }

  const latest = book.categories.flatMap((c) => c.rules).reduce((a, r) => (r.added > a ? r.added : a), "");

  return (
    <>
      <section aria-label="Rule sets" className="grid gap-4 md:grid-cols-2">
        {book.rulesets.map((rs) => (
          <Card key={rs.id}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="font-mono text-muted-foreground">{rs.id}</span> {rs.name}
              </CardTitle>
              <CardDescription>{rs.description}</CardDescription>
              <CardAction>{rs.is_default && <Badge>Current</Badge>}</CardAction>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-1.5">
              {rs.rule_ids.map((id) => (
                <Badge key={id} variant="outline" className="font-mono" asChild>
                  <a href={`#${id}`}>{id}</a>
                </Badge>
              ))}
            </CardContent>
            <CardFooter>
              <Button variant="outline" size="sm" asChild>
                <Link href={`/strategy?rules=${rs.id}`}>
                  Replay with {rs.id} <ArrowRightIcon />
                </Link>
              </Button>
            </CardFooter>
          </Card>
        ))}
      </section>

      {book.categories.map((cat) => (
        <Card key={cat.id} id={cat.id} className="scroll-mt-20">
          <CardHeader>
            <CardTitle>{cat.name}</CardTitle>
            <CardDescription>{cat.summary}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col">
            {cat.rules.map((r, i) => (
              <div key={r.id} id={r.id} className="scroll-mt-20">
                {i > 0 && <Separator className="my-4" />}
                <div className="grid gap-3 sm:grid-cols-[4rem_minmax(0,1fr)_auto] sm:items-start">
                  <Badge variant="secondary" className="w-fit font-mono text-sm">
                    {r.id}
                  </Badge>
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-medium">{r.title}</h3>
                      {r.added === latest && <Badge className="bg-level text-black">New</Badge>}
                      {r.optional && <Badge variant="outline">Optional · on by default</Badge>}
                    </div>
                    <p className="max-w-[70ch] text-sm text-muted-foreground">{r.detail}</p>
                    {r.note && <p className="text-xs text-muted-foreground">{r.note}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground sm:flex-col sm:items-end">
                    <span>Added {dayLabel(r.added, { weekday: undefined, year: "numeric" })}</span>
                    <span className="flex gap-1">
                      {book.rulesets.map((rs) => (
                        <Badge
                          key={rs.id}
                          variant={r.rulesets.includes(rs.id) ? "outline" : "ghost"}
                          className={r.rulesets.includes(rs.id) ? "font-mono" : "font-mono line-through opacity-50"}
                          title={r.rulesets.includes(rs.id) ? `Enforced in ${rs.id}` : `Not in ${rs.id}`}
                        >
                          {rs.id}
                        </Badge>
                      ))}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
    </>
  );
}

function RulesSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-44" />
        <Skeleton className="h-44" />
      </div>
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className="h-48" />
      ))}
    </div>
  );
}
