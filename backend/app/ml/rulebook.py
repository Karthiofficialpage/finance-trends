"""The written rule book. Single source of truth for what the UI shows.

Every rule here is enforced in `app.ml.strategy` under the same ID. When a rule changes:
add/modify it here, implement it there, and add a new RuleSet so old and new can be compared.
"""

from dataclasses import dataclass

from app.ml.bands import NEAR
from app.ml.strategy import (
    GRID,
    MAX_OPENING_WATCH,
    MAX_TARGET_TOLERANCE,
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
                "respects the grid. Signals, 3rd-occurrence and 3rd near-touch bets in that time are skipped; "
                "zones and bands still count what happens, so a pattern seen during the watch can trade after it.",
                "2026-11-30",
                note="Optional and on by default. Works with every rule set: set the minutes (0 switches it off) "
                "next to the rule-set picker in the replay page or in the extension popup.",
                optional=True,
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
        "bands",
        "3rd near-touch in the band",
        f"Price stuck between two {GRID:g}-pt levels keeps nearing one of them without touching it (rule set v4).",
        (
            Rule(
                "B1",
                "Inside the band",
                f"Price stays strictly between two neighbouring levels {GRID:g} pts apart: no wick reaches either one. "
                "A candle whose high or low reaches a level resets the count, and it starts again from zero in the "
                "band price is in next.",
                "2026-11-30",
            ),
            Rule(
                "B2",
                "Near-touch",
                f"A low within {NEAR:g} pts above the lower level (support) or a high within {NEAR:g} pts below the "
                f"upper level (resistance) is a near-touch. Back-to-back candles in that {NEAR:g}-pt strip count once: "
                f"price must pull back more than {NEAR:g} pts from the level before the next one counts. "
                "The first candle in a band never counts.",
                "2026-11-30",
            ),
            Rule(
                "B3",
                "3rd near-touch: order",
                "On the 3rd near-touch of the same level, enter at that candle's close: BUY at support, target the "
                "upper level, wrong if a candle closes below the lower level; SELL at resistance, target the lower "
                "level, wrong if a candle closes above the upper level. Then the count starts over.",
                "2026-11-30",
                note="Example, 30 Nov 2026: band 25,830.30-25,880.30, lows at 11:10, 11:45 and 11:56 came within 10 pts "
                "of 25,830.30 without touching it; price then reached 25,880.30 at 12:08.",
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
                f"(R4 bets: {GRID:g} points from entry; B3 bets: the band's other level). The close does not matter.",
                "2026-11-30",
            ),
            Rule(
                "X2",
                "Close back across = wrong",
                "Wrong when a candle closes back across the broken level before the target is reached (R4 bets: closes beyond the zone's highest high / lowest low; B3 bets: closes back beyond the near-touched level).",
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
        ),
    ),
)
