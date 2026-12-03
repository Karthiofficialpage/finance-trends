"""The written rule book. Single source of truth for what the UI shows.

Every rule here is enforced in `app.ml.strategy` under the same ID. When a rule changes:
add/modify it here, implement it there, and add a new RuleSet so old and new can be compared.
"""

from dataclasses import dataclass

from app.ml.strategy import (
    FVG_LOOKBACK,
    FVG_MIN_GAP,
    GRID,
    MAX_ENTRY_DISTANCE,
    MAX_OPENING_WATCH,
    MAX_TARGET_TOLERANCE,
    MAX_TRADES_PER_DAY,
    OPENING_WATCH,
    RULESETS,
    TARGET_TOLERANCE,
    TRIGGER,
)
from app.ml.zones import MAX_PIERCE, REJECTION


@dataclass(frozen=True, slots=True)
class Rule:
    id: str
    title: str
    detail: str
    added: str  # ISO date the rule entered the book
    note: str | None = None
    optional: bool = False  # a switch that works with every rule set, not part of one


@dataclass(frozen=True, slots=True)
class Category:
    id: str
    name: str
    summary: str
    rules: tuple[Rule, ...]


CAP = RULESETS["v2"].max_trigger_distance

RULEBOOK: tuple[Category, ...] = (
    Category(
        "setup",
        "Setup",
        "How each day's starting line is found.",
        (
            Rule(
                "S1",
                "Opening combo",
                "Look at the first two 1-minute candles of the session (09:15 and 09:16) and note their colors.",
                "2026-11-28",
            ),
            Rule(
                "S2",
                "Starting line",
                "Take the line from the 1st candle: Red → Green uses its Low, Green → Red its High, "
                "Green → Green its Low, Red → Red its High.",
                "2026-11-28",
            ),
            Rule(
                "S3",
                "Doji opening",
                "If either opening candle is a doji (open = close), there is no starting line and no trades that day.",
                "2026-11-28",
            ),
        ),
    ),
    Category(
        "levels",
        "Levels",
        "The grid that entries and targets are measured from.",
        (
            Rule(
                "L1",
                f"{GRID:g}-point grid",
                f"Mark a level every {GRID:g} points above and below the starting line, "
                f"each with a ±{TRIGGER:g}-point zone around it.",
                "2026-11-28",
            ),
        ),
    ),
    Category(
        "entry",
        "Entry",
        "When a candle close becomes a trade.",
        (
            Rule(
                "E1",
                f"{TRIGGER:g}-point close past a level",
                f"Bet DOWN when a red candle closes {TRIGGER:g}+ points below a level. Bet UP when a green candle "
                f"closes {TRIGGER:g}+ points above a level. The close must cross that line on this candle.",
                "2026-11-28",
            ),
            Rule(
                "E2",
                f"{TRIGGER:g}-{CAP:g} entry window",
                f"The entry close must be between {TRIGGER:g} and {CAP:g} points past the level. "
                f"A candle that closes more than {CAP:g} points past it moved too far at once, "
                "so the risk-reward is poor and it is skipped.",
                "2026-11-29",
                note="Added in rule set v2.",
            ),
            Rule(
                "E3",
                "One trade at a time",
                "While a trade is open, new signals are skipped.",
                "2026-11-28",
            ),
            Rule(
                "E4",
                "Opening watch",
                f"No entries in the first {OPENING_WATCH} minutes of the session, counted from the 09:15 candle "
                f"(adjustable from 0 to {MAX_OPENING_WATCH} minutes). We only watch the open to see that price "
                "respects the grid. Signals and 3rd-occurrence bets in that time are skipped; "
                "zones still count what happens, so a pattern seen during the watch can trade after it.",
                "2026-11-30",
                note="Optional and on by default. Works with every rule set: set the minutes (0 switches it off) "
                "next to the rule-set picker in the replay page or in the extension popup.",
                optional=True,
            ),
            Rule(
                "E5",
                "Fair value gap",
                f"A grid entry (E1) is taken only if the entry candle or one of the {FVG_LOOKBACK} before it leaves a "
                "fair value gap in the trade's direction: for UP, that candle's low is at least "
                f"{FVG_MIN_GAP:g} pts above the high two candles earlier (a gap price jumped over); for DOWN, its high "
                f"is at least {FVG_MIN_GAP:g} pts below the low two candles earlier. Breakouts without that push are skipped.",
                "2026-12-01",
                note="Optional and off by default. Works with every rule set; switch it on next to the rule-set picker "
                "in the replay page or in the extension popup. Backtest 2015-2026: on v1 and v2 it halves the trades and "
                "doubles the points per trade (about 0.35 to 0.74); on v3 it lowers the win rate.",
                optional=True,
            ),
            Rule(
                "E6",
                "Wait after a failure",
                f"When a trade fails (X2), no new entries until price touches a target {GRID:g} pts away, up or down: "
                f"for a grid trade the levels {GRID:g} pts above and below its broken level, for an R4 bet {GRID:g} pts "
                "above and below its entry. The near-miss distance (X5) counts for that touch. Signals and 3rd-occurrence "
                "bets before it are skipped; zones keep counting.",
                "2026-12-01",
                note="Optional and off by default. Works with every rule set; switch it on next to the rule-set picker "
                "in the replay page or in the extension popup. Backtest 2015-2026: it raises the win rate slightly but "
                "skips mostly winners, turning v1 and v2 from a gain into a loss.",
                optional=True,
            ),
            Rule(
                "E7",
                "Trend with the day",
                "A grid entry (E1) goes UP only when its close is above the session's first open (the 09:15 "
                "candle's open), and DOWN only when its close is below it. Breakouts against the day's direction "
                "are skipped.",
                "2026-12-02",
                note="Optional and off by default. Works with every rule set; switch it on in the Strategy lab or "
                "next to the rule-set picker in the replay page. Backtest 2015-2026 (v1, E4 30 min): it cuts the "
                "trades by about a third and more than doubles the points per trade.",
                optional=True,
            ),
            Rule(
                "E8",
                "Entry window",
                f"A grid entry (E1) is taken only when its close is inside a window of points past the level, for "
                f"example 17 to 25 (bounds up to {MAX_ENTRY_DISTANCE:g} pts). Closes that only just cross the "
                f"{TRIGGER:g}-point line, or that ran too far at once, are skipped.",
                "2026-12-02",
                note="Optional and off by default. Works with every rule set and on top of E2. Backtest 2015-2026: "
                "closes 15-17 and over 25 pts past the level do worst, so 17-25 keeps the better entries.",
                optional=True,
            ),
            Rule(
                "E9",
                "Daily limit",
                f"After a set number of entries (E1 or R4) in a session, from 1 to {MAX_TRADES_PER_DAY}, no more "
                "entries that day. Later signals and 3rd-occurrence bets are skipped.",
                "2026-12-02",
                note="Optional and off by default. Works with every rule set. One trade a day keeps only the first "
                "setup, which on the filtered rule sets is usually the best one.",
                optional=True,
            ),
            Rule(
                "E10",
                "Next-candle confirmation",
                "A grid entry (E1) is not taken on the trigger candle: the next candle decides, and the entry is at "
                "its close. Same: enter only if its color agrees with the signal (green for UP, red for DOWN). "
                "Follow: enter in its color's direction. If that is against the signal, it is a bet back to the "
                "broken level, wrong only if a candle closes past the next 50-pt level the other way. A doji "
                "skips the signal.",
                "2026-12-02",
                note="Optional and off by default. Works with every rule set. Backtest 2015-2026 (v1, E4 30 min, "
                "1 pt cost): Same wins 53% of trades (v1: 45%), Follow 62%; both still lose about 1.3 pts a trade "
                "over the whole history. In 2026 Follow wins 65% at -0.7 pts a trade (v1: -2.2).",
                optional=True,
            ),
            Rule(
                "E11",
                "Re-arm after target",
                "Once a grid trade (E1) reaches its target, the same level in the same direction is not traded "
                "again until a later candle touches that level (DOWN: its high reaches the level, UP: its low). "
                "Signals before that are skipped.",
                "2026-12-03",
                note="Optional and off by default. Works with every rule set. Stops a second bet on a breakout that "
                "already paid, while price drifts back without retesting the level (Dec 2, 11:02). Backtest "
                "2015-2026: about 2% fewer trades, results almost unchanged.",
                optional=True,
            ),
            Rule(
                "E12",
                "Entry cutoff at 15:00",
                "No new entries from the 15:00 candle on. Later signals, 3rd-occurrence bets and next-candle "
                "confirmations are skipped. Candles until 15:29 are still shown, and a trade that is already open "
                "keeps running until it is right, wrong or closed at the end of the day (X3).",
                "2026-12-03",
            ),
        ),
    ),
    Category(
        "zones",
        "Resistance & support",
        "Repeated rejections past the same 15-point line (rule set v3). Support is the mirror of resistance, using lows and the −15 lines.",
        (
            Rule(
                "R1",
                "Occurrence",
                f"A candle pushes up (its high is at least the previous candle's high), its high goes 0-{MAX_PIERCE:g} pts past a level's +{TRIGGER:g} line, and the very next candle closes more than {REJECTION:g} pts below that high. That is one occurrence on that line. The opening candles (09:15, 09:16) don't count.",
                "2026-11-29",
                note="One occurrence alone is not a resistance; the 1st is marked once a 2nd happens on the same line.",
            ),
            Rule(
                "R2",
                "Same range, 2nd occurrence",
                f"Occurrences belong to the same range when they go past the same +{TRIGGER:g} line, even if their highs differ by several points. Between occurrences price must drop back fully below the line. The zone runs from the line up to the highest occurrence high.",
                "2026-11-29",
            ),
            Rule(
                "R3",
                "Wait for the 3rd",
                "While a line has 2 occurrences, entries whose path crosses its zone are skipped: we wait for the 3rd.",
                "2026-11-29",
            ),
            Rule(
                "R4",
                "3rd occurrence: bet",
                f"When price pushes past the line a 3rd time, bet the other way at that candle's close: DOWN at resistance, UP at support. Target {GRID:g} pts from entry. Wrong if a candle closes above the zone's highest high (below the lowest low for support).",
                "2026-11-29",
            ),
            Rule(
                "R5",
                "Broken zone",
                "A candle closing above the zone's highest high (below the lowest low for support) breaks the zone and the count starts over.",
                "2026-11-29",
            ),
        ),
    ),
    Category(
        "exit",
        "Exit",
        "How a prediction is marked right or wrong.",
        (
            Rule(
                "X1",
                "Target = right",
                f"Right when a candle's low (sell) or high (buy) touches the next level {GRID:g} points from the broken level "
                f"(R4 bets: {GRID:g} points from entry). The close does not matter.",
                "2026-11-30",
            ),
            Rule(
                "X2",
                "Close back across = wrong",
                "Wrong when a candle closes back across the broken level before the target is reached (R4 bets: closes beyond the zone's highest high / lowest low).",
                "2026-11-28",
            ),
            Rule(
                "X3",
                "End of day",
                "A trade still open at the session's last candle is closed at that candle's close.",
                "2026-11-28",
            ),
            Rule(
                "X4",
                "Same-candle tie",
                "If one candle both touches the target and closes back across the level, it counts as right.",
                "2026-11-28",
            ),
            Rule(
                "X5",
                "Near-miss target",
                f"A candle's low (sell) or high (buy) within {TARGET_TOLERANCE:g} points of the target counts as a touch "
                f"(adjustable from 0 to {MAX_TARGET_TOLERANCE:g} points). "
                "The exit is then at that low/high, the best price actually traded.",
                "2026-11-30",
                note="Optional and on by default. Works with every rule set: set the distance or switch it off (exact touch only) "
                "next to the rule-set picker in the replay page or in the extension popup.",
                optional=True,
            ),
            Rule(
                "X6",
                "Quick exit",
                "If the candle right after the entry candle closes against the trade (for a sell, a close above "
                "the entry candle's close; for a buy, a close below it), the trade is closed at that close and "
                "counts as Wrong. A target touch on that same candle still counts as Right.",
                "2026-12-03",
                note="Optional and off by default. Works with every rule set and every entry (E1, E10, R4). "
                "Switch it on next to the rule-set picker in the replay page, on the live page or in the lab.",
                optional=True,
            ),
            Rule(
                "X7",
                "Close in the take-profit range",
                "A wick reaching the X5 range is not enough: the trade is right only when a candle closes "
                "inside it or beyond (for a sell, a close at or below target + the X5 distance; for a buy, at or "
                "above target - the X5 distance). The exit is then booked as X5 books it, at that candle's "
                "low/high. An entry already past that line (no room to win) is skipped.",
                "2026-12-03",
                note="Optional and off by default. Works with every rule set and every entry (E1, E10, R4), "
                "and uses the X5 distance you set (the exact target when X5 is off).",
                optional=True,
            ),
            Rule(
                "X8",
                "Limit-order fill",
                "A win exits at exactly target - the X5 distance (buy) or target + the X5 distance (sell), as "
                "a resting limit order would fill, instead of at the candle's low/high, which is only known "
                "once the candle has closed. An entry already past that price (no room to win) is skipped.",
                "2026-12-03",
                note="Optional and off by default. Works with every rule set and every entry, and with X7.",
                optional=True,
            ),
            Rule(
                "X9",
                "Book at the close",
                "A win is booked at the close of the candle that reached the take-profit, not at its low/high "
                "or a limit price: the price a trade managed after each candle closes actually gets. If that "
                "close is behind the entry, the trade counts as Wrong.",
                "2026-12-03",
                note="On by default in the replay and live pages and the API (switch it off to book wins at "
                "the candle's low/high as before). Works with every rule set and every entry; takes precedence "
                "over X8.",
                optional=True,
            ),
            Rule(
                "X10",
                "Body in the target's range",
                "On top of the X5 touch, the trade is right only when a candle closes inside the target's "
                "±15 range or beyond (for a sell, a close at or below target + 15; for a buy, at or above "
                "target - 15). An entry already inside that range (no room to win) is skipped.",
                "2026-12-03",
                note="Optional and off by default. Works with every rule set and every entry (E1, E10, R4), "
                "and with X5, X7, X8 and X9.",
                optional=True,
            ),
            Rule(
                "X11",
                "Wick stop",
                "A candle whose high (sell) or low (buy) reaches the wrong line (the broken level; for an E10 "
                "flip the next level beyond it; for an R4 bet the zone's edge) closes the trade at that "
                "candle's close as Wrong, without waiting for a close across the line. A target touch on the "
                "same candle still counts as Right.",
                "2026-12-03",
                note="Optional and off by default. Works with every rule set and every entry.",
                optional=True,
            ),
            Rule(
                "X12",
                "Max loss",
                "A resting stop order a set number of points from the entry price (above it for a sell, below "
                "it for a buy). A wick reaching it closes the trade there as Wrong, at the candle's open if it "
                "gapped past. A candle reaching both the stop and the take-profit counts as a stop: 1-minute "
                "candles can't tell which came first.",
                "2026-12-03",
                note="Optional and off by default (0). Works with every rule set and every entry; set the "
                "distance next to the rule-set picker in the replay page.",
                optional=True,
            ),
        ),
    ),
)
