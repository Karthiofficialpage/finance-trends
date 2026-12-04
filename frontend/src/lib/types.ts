export type Color = "green" | "red" | "doji";
export type Side = "up" | "down";
export type Outcome = "target" | "failed" | "eod";

export type Bar = { time: number; open: number; high: number; low: number; close: number };

export type Trade = {
  side: Side;
  level: number;
  target: number;
  entry_time: number;
  entry_price: number;
  trigger_distance: number;
  exit_time: number;
  exit_price: number;
  outcome: Outcome;
  points: number;
  minutes: number;
  rule: string;
  exit_rule?: string; // "X6" quick exit, "X7" close in range, "X9" booked at the close, "X10" close in the target's range, "X11" wick stop
  take_profit?: number; // X7/X8: the price that makes a win (the target when both are off)
};

export type Zone = {
  kind: "resistance" | "support";
  top: number;
  bottom: number;
  start: number;
  end: number;
  end_reason: "open" | "third" | "broken";
  occurrences: { time: number; price: number; n: number }[];
};

export type Skip = {
  side: Side;
  level: number;
  time: number;
  price: number;
  trigger_distance: number;
  rule: string;
  reason: string;
};

export type DaySummary = {
  date: string;
  combo: [Color, Color] | null;
  trades: number;
  right: number;
  wrong: number;
  eod: number;
  skipped: number;
  skipped_by_rule: Record<string, number>;
  net_points: number;
  win_rate: number | null;
};

export type DayDetail = {
  ruleset: string;
  tolerance: boolean; // X5 near-miss target switch
  summary: DaySummary;
  anchor: number | null;
  anchor_source: string | null;
  note: string | null;
  rules: {
    grid: number;
    trigger: number;
    max_trigger_distance: number | null;
    target_tolerance: number; // X5 distance, 0 when off
    opening_watch: number; // E4 minutes, 0 when off
    fair_value_gap: boolean; // E5
    fail_wait: boolean; // E6
    trend: boolean; // E7 trend with the day
    entry_min: number | null; // E8 entry window, pts past the level (null = no bound)
    entry_max: number | null;
    max_trades: number; // E9 entries a day, 0 = no limit
    confirm?: string; // E10 next-candle confirmation: "off", "same" or "follow"
    rearm?: boolean; // E11 re-arm after target
    quick_exit?: boolean; // X6 quick exit
    close_exit?: boolean; // X7
    limit_fill?: boolean; // X8
    close_book?: boolean; // X9
    zone_close?: boolean; // X10
    wick_stop?: boolean; // X11
    max_loss?: number; // X12
  };
  levels: number[];
  bars: Bar[];
  trades: Trade[];
  skipped: Skip[];
  zones: Zone[];
  /** the separate scalp strategy (SC1-SC5) on this day, guarded against the grid trades above */
  scalp: ScalpDay | null;
  /** Level Break on this day, when the replay page turned it on (lb=on) */
  level_break?: LevelBreakLayer | null;
  /** client only: "Only Level Break" is on, so the grid's trades and alerts are hidden */
  hide_grid?: boolean;
  prev_date: string | null;
  next_date: string | null;
};

export type ScalpOutcome = "target" | "stop" | "eod";

export type ScalpTrade = {
  side: Side;
  entry_time: number;
  entry_price: number;
  take_profit: number; // price
  stop: number; // price
  exit_time: number;
  exit_price: number;
  outcome: ScalpOutcome;
  points: number;
  minutes: number;
};

export type ScalpDay = {
  top: number; // SC1 opening range
  bottom: number;
  range_start: number;
  range_end: number;
  trade_from: number; // SC2: breakouts trade from this candle
  take_profit: number; // SC3 bracket in points
  stop: number;
  guard: string; // SC5
  trades: ScalpTrade[];
  net_points: number;
};

/** Level Break's trades on the replay page (rules B1-B5, T1-T5). */
export type LevelBreakTrade = {
  side: Side;
  level: number; // the broken level
  entry_time: number;
  entry_price: number;
  take_profit: number; // T1 target price
  stop: number | null; // T3 stop-loss price (null when off)
  exit_time: number;
  exit_price: number;
  outcome: ScalpOutcome; // target, stop (T2-T4) or eod
  exit_rule: string; // T1, T2, T3, T4 or EOD
  flip: boolean; // against the break: back toward the broken level
  points: number;
  minutes: number;
};

export type LevelBreakLayer = {
  anchor: number;
  params: Record<string, string | number | boolean>;
  trades: LevelBreakTrade[];
  net_points: number;
};

export type DaysIndex = { first: string | null; last: string | null; count: number; days: string[] };

export type MonthSummary = {
  ruleset: string;
  tolerance: boolean;
  target_tolerance: number; // X5 distance in points, 0 when off
  opening_watch: number; // E4 minutes after the open with no entries, 0 when off
  fair_value_gap: boolean; // E5 fair value gap entry filter
  fail_wait: boolean; // E6 wait after a failed trade
  trend: boolean; // E7
  entry_min: number | null; // E8
  entry_max: number | null;
  max_trades: number; // E9
  confirm?: string; // E10
  rearm?: boolean; // E11
  quick_exit?: boolean; // X6
  close_exit?: boolean; // X7
  limit_fill?: boolean; // X8
  close_book?: boolean; // X9
  zone_close?: boolean; // X10
  wick_stop?: boolean; // X11
  max_loss?: number; // X12
  month: string;
  days: DaySummary[];
  trades: number;
  right: number;
  wrong: number;
  eod: number;
  skipped: number;
  net_points: number;
};

export type RuleSet = {
  id: string;
  name: string;
  description: string;
  rule_ids: string[];
  is_default: boolean;
  tracks_zones: boolean;
};

export type Rule = {
  id: string;
  title: string;
  detail: string;
  added: string;
  note: string | null;
  rulesets: string[];
  optional: boolean;
};

export type RuleCategory = { id: string; name: string; summary: string; rules: Rule[] };

export type RuleBook = { engine: string; default_ruleset: string; rulesets: RuleSet[]; categories: RuleCategory[] };

export type SyncResult = {
  ok: boolean;
  source: "yahoo" | "upload";
  trigger: "manual" | "auto" | "startup" | "upload";
  started: string; // IST "YYYY-MM-DD HH:MM:SS"
  finished: string;
  message: string;
  rows_added: number;
  days_added: string[];
  requested_from: string | null;
  requested_to: string | null;
  last_bar_before: string | null;
  last_bar_after: string | null;
};

export type DataStatus = {
  source_file: string;
  source_path: string;
  exists: boolean;
  size_mb: number;
  first_bar: string | null;
  last_bar: string | null;
  now_ist: string;
  expected_day: string; // latest weekday whose session has closed
  up_to_date: boolean;
  yahoo_from: string; // oldest day Yahoo still serves 1-minute bars for
  unreachable_gap: { from: string; to: string } | null; // missing days too old for Yahoo
  running: boolean;
  auto_sync: boolean;
  auto_sync_time: string;
  next_auto: string | null;
  last_sync: SyncResult | null;
  /** 5-minute candles sent from Investing.com by the extension (one CSV a day) */
  investing?: {
    rows: number;
    days: number;
    first_day: string | null;
    last_day: string | null;
    last_ingest: string | null;
    folder: string;
  } | null;
};

/** One full set of strategy options, as the strategy lab API takes and returns them. */
export type LabConfig = {
  ruleset: string;
  tolerance: boolean;
  near_miss: number; // X5 distance, 0 when X5 is off
  watch: number;
  fvg: boolean;
  fail_wait: boolean;
  trend: boolean;
  entry_min: number | null;
  entry_max: number | null;
  max_trades: number;
  confirm?: string;
  rearm?: boolean;
  quick_exit?: boolean;
  close_exit?: boolean; // X7
  limit_fill?: boolean; // X8
  close_book?: boolean; // X9
  zone_close?: boolean; // X10
  wick_stop?: boolean; // X11
  max_loss?: number; // X12
};

/** Whole-history results of one option set, after costs, with wins booked at the take-profit limit price. */
export type LabMetrics = {
  sessions: number;
  trades: number;
  trades_per_day: number;
  active_days: number; // % of sessions with a trade
  win_rate: number; // % of trades that made money after costs
  avg_win: number;
  avg_loss: number;
  per_trade: number;
  net_points: number;
  green_days: number; // % of days with trades that ended up
  green_months: number;
  years_up: number;
  years: number;
  max_drawdown: number;
  equity: { month: string; points: number }[];
  by_year: { year: number; points: number }[];
};

export type LabTag = "baseline" | "recommended" | "alternative" | "caution";

export type LabPreset = {
  id: string;
  name: string;
  summary: string;
  tag: LabTag;
  config: LabConfig;
  metrics: LabMetrics;
};

/** Settings of a scalp (the separate late range-breakout strategy, rules SC1-SC5). */
export type ScalpConfig = {
  take_profit: number; // SC3
  stop: number;
  range_minutes: number; // SC1
  start: number; // SC2: minutes after the open
  cutoff: string; // SC4: HH:MM
  guard: "none" | "same" | "flat"; // SC5
  grid: string; // id of the grid preset the guard watches
};

export type LabScalp = {
  id: string;
  name: string;
  summary: string;
  tag: LabTag;
  config: ScalpConfig;
  metrics: LabMetrics;
};

/** A grid preset and a scalp traded side by side, as one account. */
export type LabCombined = { grid: string; scalp: string; metrics: LabMetrics };

export type LabResults = {
  engine: string;
  cost: number;
  since: string | null;
  first: string | null;
  last: string | null;
  presets: LabPreset[];
  scalps: LabScalp[];
  combined: LabCombined;
};

export type LabEvaluation = { cost: number; since: string | null; config: LabConfig; metrics: LabMetrics };

/** GET /strategy/live: the latest session so far, refetched from Yahoo every few seconds. */
export type LiveData = {
  market: "pre" | "open" | "closed";
  /** IST wall clock as epoch seconds, like bar times */
  fetched_at: number;
  session_date: string | null;
  /** the strategy on the closed minutes; null before the first candle closes */
  detail: DayDetail | null;
  /** the minute still forming, while the market is open */
  forming: Bar | null;
};

/** Working Strategy: the final version being adopted (GET /working/...). */
export type WorkingSide = "both" | "up" | "down";
export type WorkingConfirm = "off" | "same" | "follow";

export type WorkingParams = {
  /** which candles the strategy runs on (not a rule; '1m' when left out) */
  candles?: Candles;
  grid: number;
  band: number;
  /** E3: minutes after 09:15 with no entries (0 = off) */
  watch: number;
  /** E4: no new entries from 15:00 */
  cutoff: boolean;
  /** E5: take buys, sells or both */
  side: WorkingSide;
  /** X5: a wick this close to the target counts, and the win fills there (0 = off) */
  near: number;
  /** E6: decide on the next candle: same color only, or follow its color */
  confirm: WorkingConfirm;
  /** X6: hard stop this many points from the entry (0 = off) */
  max_loss: number;
  /** E7: skip entries whose take-profit is closer than this (0 = off) */
  min_reward: number;
  /** X7: book a win at its candle's close (a stop if behind the entry) */
  close_book: boolean;
  /** X8: a win also needs a close inside the target's range */
  zone_close: boolean;
  /** X9: a wick reaching the stop exits at that candle's close */
  wick_stop: boolean;
};

export type WorkingTrade = {
  side: Side;
  /** the broken level, which is also the stop loss (X2) */
  level: number;
  target: number;
  /** X2: the broken level, or for an E6 flip the next level beyond it */
  stop: number;
  /** X5: where a win fills (the target when the near miss is 0) */
  take_profit: number;
  entry_time: number;
  entry_price: number;
  /** how far past the level the entry candle closed */
  distance: number;
  exit_time: number;
  exit_price: number;
  outcome: "target" | "stop" | "eod";
  points: number;
  minutes: number;
  /** E1 on the signal candle, E6 on the next candle */
  rule: string;
  /** E6 follow: the next candle went the other way, so this bets back to the broken level */
  flip: boolean;
  /** X1 target, X2 stop on close, X4 day end, X6 max-loss hard stop */
  exit_rule: string;
  /** X6: the hard stop price (null when off) */
  hard_stop: number | null;
};

export type WorkingSkip = {
  side: Side;
  level: number;
  time: number;
  price: number;
  distance: number;
  rule: string;
  reason: string;
};

export type WorkingRules = {
  name: string;
  tagline: string;
  params: WorkingParams;
  defaults: WorkingParams;
  limits: {
    min_grid: number;
    max_grid: number;
    max_band: number;
    max_watch: number;
    max_near: number;
    max_loss: number;
    max_min_reward: number;
  };
  stages: { id: string; name: string; summary: string; rules: { id: string; title: string; text: string }[] }[];
};

export type OpeningCandle = Bar & { color: "green" | "red" | "doji" };

export type WorkingDay = {
  date: string;
  prev_date: string | null;
  next_date: string | null;
  params: WorkingParams;
  setup: {
    first: OpeningCandle;
    second: OpeningCandle;
    /** null: a doji opening (S3), no starting line */
    anchor: number | null;
    uses: "low" | "high" | null;
    steps: string[];
  } | null;
  levels: { price: number; step: number; upper: number; lower: number }[];
  bars: Bar[];
  trades: WorkingTrade[];
  skipped: WorkingSkip[];
  summary: { trades: number; wins: number; stops: number; eod: number; points: number; skipped: number };
  note: string | null;
};

export type PeriodRow = {
  /** 2026-11-03, 2026-11 or 2026 */
  key: string;
  label: string;
  start: string;
  end: string;
  sessions: number;
  traded_days: number;
  green_days: number;
  trades: number;
  wins: number;
  stops: number;
  eod: number;
  points: number;
  win_rate: number | null;
  avg: number | null;
  cumulative: number;
};

export type PerformanceView = "month" | "months" | "years";

/** GET /working/performance: the settings replayed over a month, 12 months or every year. */
export type WorkingPerformance = {
  view: PerformanceView;
  title: string;
  /** points charged per trade; every points figure is net of it */
  cost: number;
  params: WorkingParams;
  rows: PeriodRow[];
  total: PeriodRow;
  max_drawdown: number;
  best_day: PeriodRow | null;
  worst_day: PeriodRow | null;
};

/** Which candles: the 1-minute history, it in 5 minutes with Investing.com's sent candles over it, or only those. */
export type Candles = "1m" | "5m" | "5m-sent";

export type ChartBar = Bar & { volume?: number };

/** GET /chart/candles */
export type ChartCandles = {
  tf: string;
  candles: Candles;
  bars: ChartBar[];
  has_more: boolean;
  total: number;
  first_day: string | null;
  last_day: string | null;
};

type PivotSet = Record<string, number | null>;
type Pivots = { classic: PivotSet; fibonacci: PivotSet; camarilla: PivotSet };

/** GET /chart/insights */
export type ChartInsights =
  | { ok: false; message: string }
  | {
      ok: true;
      day: string;
      last: { open: number; high: number; low: number; close: number; change: number; change_pct: number };
      prev: { date: string; open: number; high: number; low: number; close: number };
      pivots_next: Pivots;
      pivots_today: Pivots;
      performance: Record<string, number | null>;
      range52: { high: number; low: number; position: number | null };
      all_time: { high: number; date: string };
      volatility: { atr14: number; atr14_pct: number; range20: number; annualized20: number };
      gaps: {
        last: number;
        last_pct: number;
        avg_abs: number | null;
        up_share: number | null;
        fill_rate: number | null;
        days: number;
      };
      streak: number;
      green_share: number;
      by_weekday: { label: string; avg: number | null; up: number | null; days: number }[];
      by_month: { label: string; avg: number | null; up: number | null; years: number }[];
      profile: { label: string; high: number; low: number; range: number }[];
      opening: { range15?: number; share_of_day?: number; days?: number };
      days: number;
    };

/** Level Break: touch a level, break its range, the next candle in the corridor picks the side (GET /level-break/...). */
export type LevelBreakDirection = "color" | "fade" | "break";
export type LevelBreakTarget = "level" | "edge" | "points";

export type LevelBreakParams = {
  /** which candles the strategy runs on (not a rule; '1m' when left out) */
  candles?: Candles;
  grid: number;
  band: number;
  /** B5: minutes after 09:15 with no entries */
  watch: number;
  /** B5: no new entries from 15:00 */
  cutoff: boolean;
  side: WorkingSide;
  /** B2: the break candle's body must cross the range line */
  body_cross: boolean;
  /** B2: the touching candle may itself be the break */
  same_candle: boolean;
  /** B4: the corridor candle's color, back toward the level, or the break's way */
  direction: LevelBreakDirection;
  /** T1: the next level, the near edge of its range, or `target_pts` points */
  target: LevelBreakTarget;
  target_pts: number;
  /** T2: time exit from this candle on (0 = off) */
  after: number;
  /** T3: stop loss in points (0 = off) */
  stop: number;
  /** T4: a close back inside the range the trade left exits */
  range_stop: boolean;
};

export type LevelBreakRules = Omit<WorkingRules, "params" | "defaults" | "limits"> & {
  params: LevelBreakParams;
  defaults: LevelBreakParams;
  limits: {
    min_grid: number;
    max_grid: number;
    max_watch: number;
    max_after: number;
    max_stop: number;
    max_target_pts: number;
  };
};

/** One session under Level Break, in the Working Strategy's shape (trades: rule B4, exit_rule T1-T4 or EOD). */
export type LevelBreakDay = Omit<WorkingDay, "params"> & {
  params: LevelBreakParams;
};

export type LevelBreakPerformance = Omit<WorkingPerformance, "params"> & {
  params: LevelBreakParams;
};
