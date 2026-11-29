import { Suspense } from "react";

import { ApiStatus } from "@/components/api-status";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 px-6 py-24">
      <h1 className="text-3xl font-semibold tracking-tight">Trend</h1>
      <p className="text-zinc-600 dark:text-zinc-400">
        Market trend predictions. The dashboard arrives once the model and APIs are tuned.
      </p>
      <Suspense fallback={<p className="text-sm text-zinc-500">Checking API…</p>}>
        <ApiStatus />
      </Suspense>
    </main>
  );
}
