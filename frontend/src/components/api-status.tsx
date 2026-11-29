import { getHealth } from "@/lib/api";

export async function ApiStatus() {
  const health = await getHealth();
  const online = health !== null;

  return (
    <div className="flex items-center gap-2 text-sm">
      <span className={`size-2 rounded-full ${online ? "bg-emerald-500" : "bg-red-500"}`} aria-hidden />
      <span className="text-zinc-600 dark:text-zinc-400">
        {online ? `API online · v${health.version} · ${health.env}` : "API offline"}
      </span>
    </div>
  );
}
