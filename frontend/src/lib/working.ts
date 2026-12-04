import type { Candles, WorkingConfirm, WorkingParams, WorkingSide } from "./types";

export const CANDLE_SETS: { id: Candles; label: string; hint: string }[] = [
  { id: "1m", label: "1 min", hint: "The 1-minute history" },
  { id: "5m", label: "5 min", hint: "The history in 5-minute candles, with candles sent from Investing.com over it" },
  { id: "5m-sent", label: "5 min · sent", hint: "Only the 5-minute candles sent from Investing.com" },
];

export const parseCandles = (v: string | null | undefined): Candles =>
  CANDLE_SETS.some((c) => c.id === v) ? (v as Candles) : "1m";

/** The Working Strategy's defaults, used when the URL leaves a number out. */
export const WORKING_DEFAULTS: WorkingParams = {
  grid: 50,
  band: 15,
  watch: 30,
  cutoff: true,
  side: "both",
  near: 0,
  confirm: "off",
  max_loss: 0,
  min_reward: 0,
  close_book: false,
  zone_close: false,
  wick_stop: false,
};

const SIDES: WorkingSide[] = ["both", "up", "down"];
const CONFIRMS: WorkingConfirm[] = ["off", "same", "follow"];

/** Read the Working Strategy's numbers from URL search params; anything missing or unreadable is the default. */
export function parseWorkingParams(get: (k: string) => string | null | undefined): WorkingParams {
  const num = (k: keyof WorkingParams) => {
    const v = get(k);
    const n = v == null || v === "" ? NaN : Number(v);
    return Number.isFinite(n) ? n : (WORKING_DEFAULTS[k] as number);
  };
  const side = get("side");
  const cutoff = get("cutoff");
  return {
    candles: parseCandles(get("candles")),
    grid: num("grid"),
    band: num("band"),
    watch: Math.round(num("watch")),
    cutoff: cutoff == null ? WORKING_DEFAULTS.cutoff : cutoff !== "false",
    side: SIDES.includes(side as WorkingSide) ? (side as WorkingSide) : WORKING_DEFAULTS.side,
    near: num("near"),
    confirm: CONFIRMS.includes(get("confirm") as WorkingConfirm)
      ? (get("confirm") as WorkingConfirm)
      : WORKING_DEFAULTS.confirm,
    max_loss: num("max_loss"),
    min_reward: num("min_reward"),
    close_book: get("close_book") === "true",
    zone_close: get("zone_close") === "true",
    wick_stop: get("wick_stop") === "true",
  };
}

export const workingSearch = (day: string, p: WorkingParams) =>
  `day=${day}&candles=${p.candles ?? "1m"}&grid=${p.grid}&band=${p.band}&watch=${p.watch}&cutoff=${p.cutoff}&side=${p.side}&near=${p.near}&confirm=${p.confirm}&max_loss=${p.max_loss}&min_reward=${p.min_reward}&close_book=${p.close_book}&zone_close=${p.zone_close}&wick_stop=${p.wick_stop}`;
