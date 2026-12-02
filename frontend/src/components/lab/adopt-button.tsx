"use client";

import { CheckIcon, PinIcon, RotateCcwIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

import { adoptAction, clearAdoptedAction } from "@/app/lab/actions";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { StrategyOpts } from "@/lib/strategy-url";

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
