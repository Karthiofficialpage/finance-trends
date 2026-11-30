const num = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const price = (n: number) => num.format(n);

export const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + num.format(Math.abs(n));

export const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "text-muted-foreground");

/** Bar times are IST wall-clock encoded as UTC epoch seconds. */
export const hhmm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);

export const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions = {}) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...opts,
  });

export const monthLabel = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export const OUTCOME_LABEL = { target: "Right", failed: "Wrong", eod: "Open at close" } as const;
