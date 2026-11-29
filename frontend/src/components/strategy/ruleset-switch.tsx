"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { RuleSet } from "@/lib/types";

type Props = { day: string; current: string; rulesets: RuleSet[] };

export function RulesetSwitch({ day, current, rulesets }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Rule set</span>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={current}
        onValueChange={(v) => v && start(() => router.push(`/strategy?day=${day}&rules=${v}`))}
        aria-label="Rule set"
      >
        {rulesets.map((r) => (
          <ToggleGroupItem
            key={r.id}
            value={r.id}
            title={r.description}
            className="group data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
          >
            <span className="font-mono opacity-60">{r.id}</span> {r.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {pending && <Spinner className="text-muted-foreground" />}
    </div>
  );
}
