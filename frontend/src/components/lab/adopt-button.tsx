"use client";

import { CheckIcon, PinIcon, RotateCcwIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

import { adoptAction, adoptScalpAction, clearAdoptedAction } from "@/app/lab/actions";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { optsLabel, SCALP_NAMES, type StrategyOpts } from "@/lib/strategy-url";

/** Make a strategy the one the replay page opens with. */
export function AdoptButton({
  name,
  ruleset,
  opts,
  adopted,
  size = "sm",
}: {
  name: string;
  ruleset: string;
  opts: StrategyOpts;
  adopted: boolean;
  size?: "sm" | "default";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (adopted) {
    return (
      <Button size={size} variant="secondary" disabled>
        <CheckIcon /> Adopted
      </Button>
    );
  }
  return (
    <Button
      size={size}
      disabled={pending}
      onClick={() =>
        start(async () => {
          await adoptAction(name, ruleset, opts);
          toast.success(`Adopted “${name}”. The replay page now opens with it.`);
          router.refresh();
        })
      }
    >
      {pending ? <Spinner /> : <PinIcon />} Adopt
    </Button>
  );
}

/** Make a scalp the one the replay page shows next to the grid. */
export function AdoptScalpButton({ id, name, adopted }: { id: string; name: string; adopted: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (adopted) {
    return (
      <Button size="sm" variant="secondary" disabled>
        <CheckIcon /> Adopted
      </Button>
    );
  }
  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await adoptScalpAction(id, name);
          toast.success(`Adopted scalp “${name}”. The replay page now shows it next to the grid.`);
          router.refresh();
        })
      }
    >
      {pending ? <Spinner /> : <PinIcon />} Adopt
    </Button>
  );
}

/** Forget the adopted strategy: the replay page goes back to its defaults. */
export function ResetAdoptedButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await clearAdoptedAction();
          toast.info("The replay page is back to its defaults.");
          router.refresh();
        })
      }
    >
      {pending ? <Spinner /> : <RotateCcwIcon />} Back to defaults
    </Button>
  );
}

/**
 * Adopt what the controls show right now (grid options and/or scalp), so the replay page, the live
 * page and a later visit open with it. Only the parts that differ from the adopted ones are adopted.
 */
export function AdoptCurrentButton({
  ruleset,
  opts,
  grid,
  scalp,
}: {
  ruleset: string;
  opts: StrategyOpts;
  /** the grid options differ from the adopted strategy */
  grid: boolean;
  /** the scalp differs from the adopted scalp */
  scalp: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!grid && !scalp) {
    return (
      <Button size="sm" variant="secondary" disabled>
        <CheckIcon /> Adopted
      </Button>
    );
  }
  const label = optsLabel(opts);
  const name = `Custom: ${ruleset}${label ? ` + ${label}` : ""}`;
  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          if (grid) await adoptAction(name, ruleset, opts);
          if (scalp) await adoptScalpAction(opts.scalp, SCALP_NAMES[opts.scalp]);
          toast.success("Adopted these settings. Live and the replay now open with them.");
          router.refresh();
        })
      }
    >
      {pending ? <Spinner /> : <PinIcon />} Adopt these settings
    </Button>
  );
}
