"""One-shot bridge for the S115 Node game routes, using fixed fictional inputs."""

from contextlib import closing
from datetime import date, timedelta
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import sys

from game_runtime.predict_bridge import model_from_record
from s115_ledger import INITIAL_CASH, LOOKBACK, SESSION_DATES, SessionLedger, s112


SCENARIOS = ("normal", "missing-close")
MISSING_CLOSE_INDEX = 5


def fictional_market(scenario):
    """Extend the pinned synthetic closes, using only prior closes for prediction."""
    snapshot = s112.synthetic_snapshot("original")
    pin = sha256(s112.canonical(snapshot)).hexdigest()
    history = [row["close_cents"] / 100 for row in snapshot["rows"][s112.CODES[0]]]
    closes = (104.4, 108.3, 112.6, 117.5, 122.4, 126.8,
              128.2, 130.4, 128.7, 123.5, 120.2, 119.4)
    overnight_changes = (0.09, 0.3, -0.2, 0.4, 0.3, 0.4, 0.3, -0.2, 0.1, -0.4, -0.3, -0.2)
    previous_close = history[-1]
    for index, day in enumerate(SESSION_DATES):
        previous_day = date.fromisoformat(day) - timedelta(days=1)
        opening_price = round(previous_close + overnight_changes[index], 2)
        close = closes[index]
        published_close = None if scenario == "missing-close" and index == MISSING_CLOSE_INDEX else close
        inputs = {
            "confirmed_at": f"{previous_day}T12:00:00.000Z",
            "opening_price": opening_price,
            "closing_price": published_close,
        }
        if index == 0:
            inputs["snapshot_id"] = pin
        elif None not in history[-LOOKBACK:]:
            inputs.update(
                synthetic_history=history[-LOOKBACK:],
                observed_at=f"{SESSION_DATES[index - 1]}T08:00:00.000Z",
            )
        yield inputs
        history.append(published_close)
        previous_close = close


def visible_drawdown(ledger):
    result = ledger.drawdown()
    # The ledger includes all outstanding dates internally. Expose only observed gaps.
    result["reasons"] = [reason for reason in result["reasons"] if reason["reason"] == "missing_close"]
    return result


class RunRequestError(ValueError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def start_run(path, payload):
    scenario = payload["scenario"]
    if scenario not in SCENARIOS:
        raise ValueError("unknown synthetic scenario")
    model = model_from_record(payload["model"])
    # Exclusive creation prevents an existing run from being replaced.
    path.touch(mode=0o600, exist_ok=False)
    with closing(sqlite3.connect(path)) as db:
        ledger = SessionLedger(db, model)
        with db:
            db.execute("CREATE TABLE s115_scenario (scenario TEXT NOT NULL)")
            db.execute("INSERT INTO s115_scenario VALUES (?)", (scenario,))
            if "metadata" in payload:
                db.execute("CREATE TABLE s119_start (metadata TEXT NOT NULL)")
                db.execute("INSERT INTO s119_start VALUES (?)", (json.dumps(payload["metadata"]),))
        return {"total": len(SESSION_DATES), "cash": INITIAL_CASH,
                "drawdown": visible_drawdown(ledger), "model_id": ledger.model_id}


class ReadOnlyLedger(SessionLedger):
    """Use the ledger's row and drawdown readers without initializing its schema."""

    def __init__(self, connection):
        self._db = connection

    def history(self):
        return [{"receipt": json.loads(receipt), "mark": json.loads(mark)}
                for receipt, mark in self._rows()]


def status_run(path):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("BEGIN")
        (metadata,) = db.execute("SELECT metadata FROM s119_start").fetchone()
        (scenario,) = db.execute("SELECT scenario FROM s115_scenario").fetchone()
        model_id, model = db.execute("SELECT model_id, parameters FROM s115_model_pin").fetchone()
        ledger = ReadOnlyLedger(db)
        history = ledger.history()
        last = history[-1]["mark"] if history else {"cash": INITIAL_CASH, "shares": 0, "equity": INITIAL_CASH}
        return {**json.loads(metadata), "scenario": scenario, "model_id": model_id,
                "model": json.loads(model), "rows": history, "initial_cash": INITIAL_CASH,
                "completed": len(history), "total": len(SESSION_DATES), "cash": last["cash"],
                "shares": last["shares"], "equity": last["equity"],
                "drawdown": visible_drawdown(ledger)}


def step_run(path, step):
    if type(step) is not int or not 1 <= step <= len(SESSION_DATES):
        raise RunRequestError(400, "日数を確認してください。")
    if not path.is_file():
        raise RunRequestError(404, "練習が見つかりません。新しい練習を開始してください。")
    with closing(sqlite3.connect(path.as_uri() + "?mode=rw", uri=True)) as db:
        (scenario,) = db.execute("SELECT scenario FROM s115_scenario").fetchone()
        if scenario not in SCENARIOS:
            raise ValueError("invalid stored scenario")
        (parameters,) = db.execute("SELECT parameters FROM s115_model_pin WHERE singleton = 1").fetchone()
        ledger = SessionLedger(db, model_from_record(json.loads(parameters)))
        (completed,) = db.execute("SELECT COUNT(*) FROM s113_receipts").fetchone()
        if step > completed + 1:
            raise RunRequestError(409, "1日ずつ進めてください。")
        inputs = list(fictional_market(scenario))[step - 1]
        result = ledger.record_session(SESSION_DATES[step - 1], **inputs)
        return {"step": step, **result, "drawdown": visible_drawdown(ledger)}


if __name__ == "__main__":
    operation, filename = sys.argv[1:]
    path = Path(filename)
    payload = json.loads(sys.stdin.buffer.read())
    try:
        if operation == "start":
            result = start_run(path, payload)
        elif operation == "status":
            result = status_run(path)
        elif operation == "step":
            if not isinstance(payload, dict) or payload.keys() != {"step"}:
                raise RunRequestError(400, "日数を確認してください。")
            result = step_run(path, payload["step"])
        else:
            raise RunRequestError(400, "Unknown operation")
    except RunRequestError as error:
        result = {"status": error.status, "error": str(error)}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
