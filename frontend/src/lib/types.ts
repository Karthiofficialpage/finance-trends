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
  exit_rule?: string; // "X6" quick exit, "X7" close in the take-profit range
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
  };
  levels: number[];
  bars: Bar[];
  trades: Trade[];
  skipped: Skip[];
  zones: Zone[];
  /** the separate scalp strategy (SC1-SC5) on this day, guarded against the grid trades above */
  scalp: ScalpDay | null;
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
  month: string;
  days: DaySummary[];
  trades: number;
  right: number;
  wrong: number;
  eod: number;
  skipped: number;
  net_points: number;
};

export type RuleSet = { id: string; name: string; description: string; rule_ids: string[]; is_default: boolean; tracks_zones: boolean };

export type Rule = { id: string; title: string; detail: string; added: string; note: string | null; rulesets: string[]; optional: boolean };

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

export type LabPreset = { id: string; name: string; summary: string; tag: LabTag; config: LabConfig; metrics: LabMetrics };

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

export type LabScalp = { id: string; name: string; summary: string; tag: LabTag; config: ScalpConfig; metrics: LabMetrics };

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
