"""Room-wide functional furniture for the fixed synthetic V7 practice."""
import math

MONITOR = "monitor"
COMPARISON_DESK = "comparison_desk"
ITEMS = (MONITOR, COMPARISON_DESK)
LOOKBACK = 3
COEFFICIENT = 2.0  # Provisional log-probability tilt per unit of return.
MAX_TILT = 0.25

# Synthetic industry closes indexed alongside the individual observations.
INDUSTRY_HISTORY = (
    95, 96, 95, 96, 97, 96, 97, 98,
    99, 98, 99, 100, 99, 100, 101, 100,
    100, 101, 102, 101, 100, 99, 100, 101, 102, 103, 102, 103,
    104, 103, 102, 101, 102, 103, 104, 105, 104, 103, 104, 105,
)
INDUSTRY_STEPS = (104, 104, 103, 102, 101, 102, 103, 104, 104, 105, 105, 106)


def initialize(db, *, seed_test_ownership=False):
    db.execute("CREATE TABLE IF NOT EXISTS functional_furniture_owned(id TEXT PRIMARY KEY)")
    db.execute("""CREATE TABLE IF NOT EXISTS functional_furniture_slot(
        slot INTEGER PRIMARY KEY CHECK(slot = 1), id TEXT NOT NULL)""")
    if seed_test_ownership:
        db.executemany("INSERT OR IGNORE INTO functional_furniture_owned VALUES(?)",
                       ((item,) for item in ITEMS))


def state(db):
    owned = [item for (item,) in db.execute("SELECT id FROM functional_furniture_owned ORDER BY id")]
    slot = db.execute("SELECT id FROM functional_furniture_slot WHERE slot=1").fetchone()
    return {"owned": owned, "active": slot[0] if slot else None}


def command(db, action, item):
    if action == "furniture_place":
        if item not in ITEMS:
            return {"error": "unknown functional furniture"}
        if not db.execute("SELECT 1 FROM functional_furniture_owned WHERE id=?", (item,)).fetchone():
            return {"error": "functional furniture is not owned"}
        db.execute("INSERT INTO functional_furniture_slot VALUES(1, ?) "
                   "ON CONFLICT(slot) DO UPDATE SET id=excluded.id", (item,))
    elif action == "furniture_remove":
        db.execute("DELETE FROM functional_furniture_slot WHERE slot=1")
    return state(db)


def recent_return(history):
    if history is None or len(history) <= LOOKBACK:
        return None
    start, end = history[-LOOKBACK - 1], history[-1]
    if not all(type(price) in (float, int) and math.isfinite(price) and price > 0
               for price in (start, end)):
        return None
    return end / start - 1


def tilt_for(item, history, industry=None):
    if item not in ITEMS:
        return 0.0
    change = recent_return(history)
    if change is None:
        return 0.0
    if item == COMPARISON_DESK:
        if industry is None or len(industry) != len(history):
            return 0.0
        benchmark = recent_return(industry)
        if benchmark is None:
            return 0.0
        change -= benchmark
    return max(-MAX_TILT, min(MAX_TILT, COEFFICIENT * change))


def adjust_probabilities(probabilities, tilt):
    if not tilt:
        return probabilities
    weighted = dict(probabilities, UP=probabilities["UP"] * math.exp(tilt),
                    DOWN=probabilities["DOWN"] * math.exp(-tilt))
    total = sum(weighted.values())
    return {key: value / total for key, value in weighted.items()}
