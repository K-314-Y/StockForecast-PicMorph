"""Pinned, one-step forecasts and settlement for the dedicated V7 profile."""
import re
from time import time
from contextlib import contextmanager
from functools import partial
import subprocess
import json
import math
from pathlib import Path
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "game_runtime"), str(ROOT / "v7-coin-source")]
from prototype import Room
from predict_bridge import FUTURE, SYNTHETIC_PRICES
from model_record import model_from_record
from challenge import KEYS, _simulate
from v7 import functional_furniture as furniture

ROUND_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
PASS_ZONES = {"near": [26, 46], "far": [54, 74]}

MARKET = "v7-fixed-12-v1"
INTERVALS = [f"{MARKET}/{day:02}" for day in range(1, len(FUTURE) + 1)]
READ_ONLY = ("state", "inspect", "reveal", "furniture_state")
ACTIONS = (*READ_ONLY, "pass", "init", "read", "settle", "buy", "place", "store",
           "furniture_place", "furniture_remove")


class ProfileRoom(Room):
    """Enlist original Room operations in the forecast database transaction."""

    def __init__(self, connection, *, initialize=False):
        self.connection = connection
        if initialize:
            super().__init__(None)

    @contextmanager
    def tx(self):
        yield self.connection


def review(pre, actors=None, history=None, close=None):
    tilt = pre.get("functionalFurniture", {}).get("tilt", 0)
    adjust = partial(furniture.adjust_probabilities, tilt=tilt) if tilt else None
    rows = []
    for i, pinned in enumerate(pre["readings"]):
        row = {k: pinned[k] for k in ("characterId", "decisionId", "modelId")}
        row.update(directionStatus="pending", pnl=dict(status="pending", value=None))
        if close is not None:
            sim = _simulate(model_from_record(actors[i]["parameters"]), (close,),
                            price_history=history, adjust=adjust)
            if not math.isfinite(sim["profit_coins"]):
                raise ValueError("non-finite settlement profit")
            step, = sim["history"]
            if (sim["effective_sha256"] != pinned["modelId"] or step["predicted"] != pinned["direction"]
                    or step["action"] != pinned["signal"]
                    or step["prediction"] != {k: round(pinned["probabilities"][k], 6) for k in KEYS}):
                raise ValueError("pinned model or decision changed")
            row.update(directionStatus="correct" if step["actual"] == pinned["direction"] else "incorrect",
                       side="BUY" if sim["trades"] else "NONE",
                       pnl=dict(status="confirmed", value=sim["profit_coins"], unit="仮想コイン",
                                basis="1区間の終値評価・手数料込み"))
        rows.append(row)
    return dict(comparisonId=pre["comparisonId"], marketKey=MARKET, targetDate=pre["targetDate"],
                actualClose=close, readings=rows)


def settlement_status(pre, result, missing):
    if result is not None:
        return "settled"
    if missing:
        return "missing_close"
    return "awaiting_settlement" if pre else "unpinned"


def wallet_state(db, room):
    wallet = room.snapshot()
    wallet["placed"] = wallet["purchase_state"] == "owned" and bool(db.execute("SELECT 1 FROM placement WHERE id='sofa_001'").fetchone())
    return wallet


def play_pass(db, room, request):
    power = request.get("power")
    distance = request.get("distance")
    round_id = request.get("roundId")
    if (set(request) != {"action", "power", "distance", "roundId"}
            or not isinstance(round_id, str) or not ROUND_ID.fullmatch(round_id)
            or type(power) is not int
            or not 0 <= power <= 100 or distance not in ("near", "far")):
        return {"error": "パスの強さを確認してください"}
    low, high = PASS_ZONES[distance]
    outcome = "short" if power < low else "over" if power > high else "catch"
    # The receipt insert and wallet update share run's IMMEDIATE transaction.
    inserted = db.execute(
        "INSERT INTO pass_rounds(round_id,distance,power,outcome) VALUES(?,?,?,?) "
        "ON CONFLICT(round_id) DO NOTHING", (round_id, distance, power, outcome)
    ).rowcount
    if not inserted:
        saved = db.execute("SELECT distance,power,outcome FROM pass_rounds WHERE round_id=?",
                           (round_id,)).fetchone()
        if saved != (distance, power, outcome):
            return {"error": "このパスの記録と一致しません"}
    credit = 0
    capped = False
    if outcome == "catch":
        if inserted:
            now = time()
            # The write lock covers both the rolling count and the new receipt.
            rewarded = db.execute(
                "SELECT count(*) FROM pass_catches WHERE credit=3 AND caught_at>?",
                (now - 3600,)
            ).fetchone()[0]
            capped = rewarded >= 5
            credit = 0 if capped else 3
            db.execute("INSERT INTO pass_catches(round_id,caught_at,credit) VALUES(?,?,?)",
                       (round_id, now, credit))
        else:
            # Legacy catches have no timestamp. Never re-award them.
            capped = db.execute("SELECT credit FROM pass_catches WHERE round_id=?",
                                (round_id,)).fetchone() == (0,)
    if credit and db.execute("UPDATE wallet SET balance=balance+? WHERE id=1", (credit,)).rowcount != 1:
        raise ValueError("missing room wallet")
    return dict(outcome=outcome, credit=credit, duplicate=not inserted, capped=capped, wallet=wallet_state(db, room))


def run(db, request):
    action = request["action"]
    db.execute("BEGIN" if action in READ_ONLY else "BEGIN IMMEDIATE")
    if action == "init":
        ProfileRoom(db, initialize=True)
        db.execute("CREATE TABLE IF NOT EXISTS forecasts(id TEXT PRIMARY KEY, actors TEXT NOT NULL, forecast TEXT NOT NULL, review TEXT)")
        db.execute("CREATE TABLE IF NOT EXISTS placement(id TEXT PRIMARY KEY)")
        db.execute("CREATE TABLE IF NOT EXISTS missing_close_attempts(id TEXT PRIMARY KEY)")
        db.execute("CREATE TABLE IF NOT EXISTS pass_days(day TEXT PRIMARY KEY)")
        db.execute("""CREATE TABLE IF NOT EXISTS pass_rounds(
            round_id TEXT PRIMARY KEY, distance TEXT NOT NULL, power INTEGER NOT NULL,
            outcome TEXT NOT NULL) WITHOUT ROWID""")
        db.execute("""CREATE TABLE IF NOT EXISTS pass_catches(
            round_id TEXT PRIMARY KEY REFERENCES pass_rounds(round_id),
            caught_at REAL NOT NULL, credit INTEGER NOT NULL CHECK(credit IN (0,3))) WITHOUT ROWID""")
        db.execute("""CREATE INDEX IF NOT EXISTS pass_reward_times
                      ON pass_catches(caught_at) WHERE credit=3""")
        furniture.initialize(db, seed_test_ownership=request.get("seed_test_furniture") is True)
        return {}
    if action in ("furniture_state", "furniture_place", "furniture_remove"):
        return furniture.command(db, action, request.get("item"))
    # The schema was initialized at launch. Reads do not run Room initialization.
    room = ProfileRoom(db)
    if action == "pass":
        return play_pass(db, room, request)
    interval = request.get("interval")
    reviewed = {key for (key,) in db.execute("SELECT id FROM forecasts WHERE review IS NOT NULL")}
    done = {key for (key,) in db.execute("SELECT id FROM intervals WHERE status='settled'")}
    if reviewed != done:
        return {"error": "保存済みの予測結果とコインの精算状態が一致しません"}
    current = next((key for key in INTERVALS if key not in done), INTERVALS[-1])
    if action == "state":
        interval = current
    if interval not in done and interval != current:
        return {"error": "前の区間を確定してください"}
    index = INTERVALS.index(interval)
    row = db.execute("SELECT actors,forecast,review FROM forecasts WHERE id=?", (interval,)).fetchone()
    pre = json.loads(row[1]) if row else None
    result = json.loads(row[2]) if row and row[2] else None
    missing = db.execute("SELECT 1 FROM missing_close_attempts WHERE id=?", (interval,)).fetchone() is not None
    if action == "reveal":
        if not pre:
            return {"error": "先に予測を固定してください"}
        return dict(result or review(pre), settlementStatus=settlement_status(pre, result, missing))
    if action == "read" and not pre:
        actors = request["actors"]
        inputs = dict(actors=actors, history=SYNTHETIC_PRICES + FUTURE[:index], interval=interval, market=MARKET)
        active_furniture = furniture.state(db)["active"]
        if active_furniture is not None:
            inputs["furniture"] = active_furniture
            if active_furniture == furniture.COMPARISON_DESK:
                inputs["industry"] = furniture.INDUSTRY_HISTORY + furniture.INDUSTRY_STEPS[:index]
        worker = Path(__file__).with_name("forecast.py")
        completed = subprocess.run([sys.executable, "-B", str(worker)], input=json.dumps(inputs),
                                   text=True, capture_output=True, check=True, timeout=3)
        pre = json.loads(completed.stdout)
        db.execute("INSERT INTO forecasts VALUES(?,?,?,NULL)", (interval, json.dumps(actors), json.dumps(pre)))
        room.settle(interval, None)
    elif action == "settle" and not result:
        if not pre:
            return {"error": "先に予測を固定してください"}
        close = FUTURE[index] if index < len(FUTURE) else None
        if close is not None:
            result = review(pre, json.loads(row[0]), SYNTHETIC_PRICES + FUTURE[:index], close)
            done.add(interval)
            room.settle(interval, result["readings"][0]["pnl"]["value"])
            db.execute("UPDATE forecasts SET review=? WHERE id=?", (json.dumps(result), interval))
            if missing:
                db.execute("DELETE FROM missing_close_attempts WHERE id=?", (interval,))
        else:
            db.execute("INSERT OR IGNORE INTO missing_close_attempts VALUES(?)", (interval,))
            missing = True
    elif action == "buy":
        room.buy()
    elif action == "place" and room.snapshot()["purchase_state"] == "owned":
        db.execute("INSERT OR IGNORE INTO placement VALUES('sofa_001')")
    elif action == "store":
        db.execute("DELETE FROM placement WHERE id='sofa_001'")
    wallet = wallet_state(db, room)
    if action == "state":
        wallet["passZones"] = PASS_ZONES
    return dict(interval=interval, intervals=INTERVALS[:min(len(done) + 1, len(INTERVALS))], comparison=pre,
                settlementStatus=settlement_status(pre, result, missing), finalized=result is not None, wallet=wallet)


if __name__ == "__main__":
    request = (dict(action="init", database=sys.argv[2]) if sys.argv[1:2] == ["--init"]
               else json.loads(sys.stdin.readline()))
    if request["action"] not in ACTIONS:
        raise ValueError("unknown room action")
    database = Path(request.pop("database"))
    readonly = request["action"] in READ_ONLY
    with sqlite3.connect(database.as_uri() + ("?mode=ro" if readonly else "?mode=rwc"), uri=True) as db:
        response = run(db, request)
    print(json.dumps(response, allow_nan=False))
