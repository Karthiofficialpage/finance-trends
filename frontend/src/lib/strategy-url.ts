/** Replay page URL. X5 (near-miss target) is on by default, so only "off" goes in the URL. */
export function strategyHref(day: string | null, ruleset: string, tolerance: boolean) {
  const q = new URLSearchParams();
  if (day) q.set("day", day);
  q.set("rules", ruleset);
  if (!tolerance) q.set("x5", "off");
  return `/strategy?${q}` as const;
}
