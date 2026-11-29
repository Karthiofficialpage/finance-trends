import { Badge } from "@/components/ui/badge";
import { getHealth } from "@/lib/api";

export async function ApiStatus() {
  const health = await getHealth();
  return health ? (
    <Badge variant="outline" className="gap-1.5">
      <span className="size-1.5 rounded-full bg-up" aria-hidden />
      API online · v{health.version} · {health.env}
    </Badge>
  ) : (
    <Badge variant="destructive">API offline</Badge>
  );
}
