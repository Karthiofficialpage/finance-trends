import "server-only";

import { env } from "./env";

export type Health = {
  status: "ok";
  name: string;
  version: string;
  env: string;
};

async function get<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${env.apiUrl}/api/v1${path}`, {
    ...init,
    headers: { Accept: "application/json", ...init?.headers },
    signal: init?.signal ?? AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`);
  return (await res.json()) as T;
}

export async function getHealth(): Promise<Health | null> {
  try {
    return await get<Health>("/health");
  } catch {
    return null;
  }
}
