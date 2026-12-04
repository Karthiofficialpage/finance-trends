import type {
  LevelBreakDay,
  LevelBreakDirection,
  LevelBreakParams,
  LevelBreakTarget,
  WorkingDay,
  WorkingSide,
} from "./types";
import { WORKING_DEFAULTS, parseCandles } from "./working";

/** Level Break's defaults: the rules as first written (corridor candle's color, next level, 5-candle time exit). */
export const LEVEL_BREAK_DEFAULTS: LevelBreakParams = {
  grid: 50,
  band: 15,
  watch: 30,
  cutoff: true,
  side: "both",
  body_cross: true,
  same_candle: false,
  direction: "color",
  target: "level",
  target_pts: 20,
  after: 5,
  stop: 0,
  range_stop: false,
};

const SIDES: WorkingSide[] = ["both", "up", "down"];
const DIRECTIONS: LevelBreakDirection[] = ["color", "fade", "break"];
const TARGETS: LevelBreakTarget[] = ["level", "edge", "points"];

/** Read Level Break's settings from URL search params; anything missing or unreadable is the default. */
export function parseLevelBreakParams(get: (k: string) => string | null | undefined): LevelBreakParams {
  const D = LEVEL_BREAK_DEFAULTS;
  const num = (k: keyof LevelBreakParams) => {
    const v = get(k);
    const n = v == null || v === "" ? NaN : Number(v);
    return Number.isFinite(n) ? n : (D[k] as number);
  };
  const bool = (k: keyof LevelBreakParams) => {
    const v = get(k);
    return v == null ? (D[k] as boolean) : v !== "false";
  };
  const pick = <T extends string>(k: keyof LevelBreakParams, all: T[]): T => {
    const v = get(k) as T;
    return all.includes(v) ? v : (D[k] as T);
  };
  return {
    candles: parseCandles(get("candles")),
    grid: num("grid"),
    band: num("band"),
    watch: Math.round(num("watch")),
    cutoff: bool("cutoff"),
    side: pick("side", SIDES),
    body_cross: bool("body_cross"),
    same_candle: bool("same_candle"),
    direction: pick("direction", DIRECTIONS),
    target: pick("target", TARGETS),
    target_pts: num("target_pts"),
    after: Math.round(num("after")),
    stop: num("stop"),
    range_stop: bool("range_stop"),
  };
}

export const levelBreakQuery = (p: LevelBreakParams) =>
  `candles=${p.candles ?? "1m"}&grid=${p.grid}&band=${p.band}&watch=${p.watch}&cutoff=${p.cutoff}&side=${p.side}&body_cross=${p.body_cross}&same_candle=${p.same_candle}&direction=${p.direction}&target=${p.target}&target_pts=${p.target_pts}&after=${p.after}&stop=${p.stop}&range_stop=${p.range_stop}`;

export const levelBreakSearch = (day: string, p: LevelBreakParams) => `day=${day}&${levelBreakQuery(p)}`;

/** The day as the Working Strategy's chart and tables read it (they only use the grid, range and candles). */
export const asWorkingDay = (d: LevelBreakDay): WorkingDay => ({
  ...d,
  params: {
    ...WORKING_DEFAULTS,
    candles: d.params.candles,
    grid: d.params.grid,
    band: d.params.band,
  },
});
