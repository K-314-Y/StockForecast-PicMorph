"""S113-9 synthetic session receipts, closing marks, and close-only drawdown."""

from contextlib import contextmanager
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

from engine import Model, PLUGIN_IDS, prediction, python_source


ROOT = Path(__file__).resolve().parent
# S112 and its sibling imports are standalone modules in the baseline.
sys.path.insert(0, str(ROOT / "mcp"))
try:
    import synthetic_observation_store as s112
finally:
    sys.path.pop(0)


SESSION_DATES = (
    "2025-02-05", "2025-02-06", "2025-02-07", "2025-02-10",
    "2025-02-11", "2025-02-12", "2025-02-13", "2025-02-14",
    "2025-02-17", "2025-02-18", "2025-02-19", "2025-02-20",
)
INITIAL_CASH = 10_000.0
LOOKBACK = 24
S111_BRIDGE = """
import { readFileSync } from 'node:fs';
import { runNextOpenPractice } from './game_runtime/next-open-practice.mjs';

const { plan, index } = JSON.parse(readFileSync(0, 'utf8'));
const step = runNextOpenPractice(plan).steps[index];
process.stdout.write(JSON.stringify(step));
"""


class SessionConflict(ValueError):
    """The date has already been committed with different inputs."""


def _price(value):
    # S111 accepts prices in this range, including its two endpoints.
    if type(value) not in (int, float) or not 0.01 <= value <= 1_000_000:
        raise ValueError("synthetic prices must be finite and in [0.01, 1000000]")
    return float(value)


def _digest(value):
    return sha256(s112.canonical(value)).hexdigest()


def _pinned_history(snapshot_id, confirmed, opening):
    # Use S112's canonical built-in bytes and validator in memory.
    for variant in s112.SCENARIOS:
        raw = s112.canonical(s112.synthetic_snapshot(variant))
        if sha256(raw).hexdigest() == snapshot_id:
            snapshot = s112.check_snapshot(raw, snapshot_id)
            break
    else:
        raise ValueError("unknown S112 snapshot")
    observed = s112.utc_timestamp(snapshot["observed_at"])
    if not observed < confirmed < opening or s112.utc_timestamp(snapshot["opening_at"]) != opening:
        raise ValueError("require observed < confirmed < opening")
    rows = snapshot["rows"][s112.CODES[0]]
    return [_price(row["close_cents"] / 100) for row in rows], snapshot["observed_at"]


def _opening_step(previous_receipts, opening_price, signal, risk_fraction):
    plan_days = [
        {"open": row["opening_price"], "close": row["opening_price"],
         "signal": row["effective_signal"]}
        for row in previous_receipts if row["effective_signal"] != "HOLD"
    ]
    plan_days.append({"open": opening_price, "close": opening_price, "signal": signal})
    # S111 requires closes and a full horizon. Neutral closes have no impact on
    # opening balances. Read the step at the end of the unpadded prefix.
    relevant_count = len(plan_days)
    plan_days.extend({"open": 100, "close": 100, "signal": "CASH"}
                     for _ in range(len(SESSION_DATES) - relevant_count))
    plan = {
        "mode": "SYNTHETIC_NEXT_OPEN_V2_DRAFT",
        "initial_close": 100,
        "risk_fraction": risk_fraction,
        "sessions": plan_days,
    }
    # The bridge emits only the relevant opening step, even for padded plans.
    result = subprocess.run(
        ["node", "--input-type=module", "-e", S111_BRIDGE],
        input=json.dumps({"plan": plan, "index": relevant_count - 1}),
        text=True, capture_output=True, check=True, timeout=10, cwd=ROOT,
    )
    return json.loads(result.stdout)


class SessionLedger:
    """One 12-session run per caller-owned SQLite connection.

    This prototype uses a separate commit for each session and requires a
    connection with no active transaction. Tests use an in-memory database.
    """

    def __init__(self, connection, model=None):
        self._db = connection
        self._model = Model() if model is None else model
        self._model_id = sha256(python_source(self._model).encode()).hexdigest()
        self._parameters = s112.canonical({
            "fast_window": self._model.fast_window,
            "slow_window": self._model.slow_window,
            "risk_fraction": self._model.risk_fraction,
            "plugin_weights": dict(zip(PLUGIN_IDS, self._model.plugin_weights)),
            "plugin_strengths": dict(zip(PLUGIN_IDS, self._model.plugin_strengths)),
        })
        with self._transaction():
            connection.execute("""
                CREATE TABLE IF NOT EXISTS s113_receipts (
                    date TEXT PRIMARY KEY NOT NULL,
                    decision_id TEXT UNIQUE NOT NULL,
                    submission BLOB NOT NULL,
                    receipt BLOB NOT NULL
                )
            """)
            connection.execute("""
                CREATE TABLE IF NOT EXISTS s113_marks (
                    date TEXT PRIMARY KEY NOT NULL REFERENCES s113_receipts(date),
                    mark BLOB NOT NULL
                )
            """)
            connection.execute("""
                CREATE TABLE IF NOT EXISTS s115_model_pin (
                    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                    model_id TEXT NOT NULL,
                    parameters BLOB NOT NULL
                )
            """)
            pin = connection.execute(
                "SELECT model_id, parameters FROM s115_model_pin WHERE singleton = 1"
            ).fetchone()
            expected = (self._model_id, self._parameters)
            if pin is not None and pin != expected:
                raise SessionConflict("run model pin differs")
            for (receipt,) in connection.execute("SELECT receipt FROM s113_receipts"):
                if json.loads(receipt)["model_id"] != self._model_id:
                    raise SessionConflict("receipt model pin differs")
            if pin is None:
                connection.execute("INSERT INTO s115_model_pin VALUES (1, ?, ?)", expected)

    @property
    def model_id(self):
        return self._model_id

    @contextmanager
    def _transaction(self):
        self._db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self._db.execute("COMMIT")
        except BaseException:
            if self._db.in_transaction:
                self._db.execute("ROLLBACK")
            raise

    def _rows(self):
        return self._db.execute("""
            SELECT receipt, mark FROM s113_receipts
            JOIN s113_marks USING (date) ORDER BY date
        """).fetchall()

    def record_session(self, day, *, confirmed_at, opening_price=None,
                       closing_price=None, snapshot_id=None,
                       synthetic_history=None, observed_at=None):
        """Append the next date, or return an identical committed submission.

        Day one accepts an S112 snapshot ID. Later days accept a fictional
        24-close history and its observation timestamp. Omit history for HOLD.
        """
        if day not in SESSION_DATES:
            raise ValueError("date is outside the fixed synthetic schedule")
        opening_at = day + "T00:00:00.000Z"
        opening = s112.utc_timestamp(opening_at)
        confirmed = s112.utc_timestamp(confirmed_at)
        if confirmed >= opening:
            raise ValueError("confirmation must precede opening")

        if snapshot_id is not None:
            if (day != SESSION_DATES[0] or synthetic_history is not None
                    or observed_at is not None or not isinstance(snapshot_id, str)
                    or re.fullmatch(r"[0-9a-f]{64}", snapshot_id) is None):
                raise ValueError("invalid first-day S112 pin")
        elif synthetic_history is not None:
            if (day == SESSION_DATES[0] or not isinstance(synthetic_history, (list, tuple))
                    or len(synthetic_history) != LOOKBACK):
                raise ValueError("later sessions require 24 synthetic history closes")
            synthetic_history = [_price(price) for price in synthetic_history]
            if not s112.utc_timestamp(observed_at) < confirmed:
                raise ValueError("observation must precede confirmation")
        elif observed_at is not None:
            raise ValueError("observation timestamp requires history")

        opening_price = _price(opening_price) if opening_price is not None else None
        closing_price = _price(closing_price) if closing_price is not None else None
        decision = {
            "date": day, "opening_at": opening_at, "confirmed_at": confirmed_at,
            "observed_at": observed_at, "snapshot_id": snapshot_id,
            "synthetic_history": synthetic_history, "model_id": self._model_id,
        }
        decision_id = _digest(decision)
        submission = s112.canonical({
            "decision": decision, "opening_price": opening_price, "closing_price": closing_price,
        })
        with self._transaction():
            saved = self._db.execute("""
                SELECT submission, receipt, mark FROM s113_receipts
                JOIN s113_marks USING (date) WHERE date = ?
            """, (day,)).fetchone()
            if saved is not None:
                if saved[0] != submission:
                    raise SessionConflict(f"conflicting session for {day}")
                return {"receipt": json.loads(saved[1]), "mark": json.loads(saved[2])}

            rows = self._rows()
            if len(rows) >= len(SESSION_DATES) or day != SESSION_DATES[len(rows)]:
                raise ValueError("append sessions in fixed date order")
            cash, shares = INITIAL_CASH, 0.0
            if rows:
                last_mark = json.loads(rows[-1][1])
                cash, shares = last_mark["cash"], last_mark["shares"]

            if snapshot_id is not None:
                synthetic_history, observed_at = _pinned_history(snapshot_id, confirmed, opening)
            reasons = []
            signal = probabilities = None
            if synthetic_history is None:
                reasons.append("missing_history")
            else:
                probabilities = prediction(self._model, tuple(synthetic_history))
                up, down = probabilities["UP"], probabilities["DOWN"]
                signal = "LONG" if up > 0.52 and up > down + 0.05 else "CASH"
            if opening_price is None:
                reasons.append("missing_open")

            step = {"side": "NONE", "execution_price": None, "gross": 0.0, "fee": 0.0}
            effective_signal = "HOLD"
            if not reasons:
                effective_signal = signal
                traded = _opening_step(
                    (json.loads(row[0]) for row in rows), opening_price, signal, self._model.risk_fraction,
                )
                step = {key: traded[key] for key in step}
                cash, shares = traded["cash"], traded["units"]

            receipt = {
                "date": day, "decision_id": decision_id, "model_id": self._model_id,
                "snapshot_id": snapshot_id, "observed_at": observed_at,
                "confirmed_at": confirmed_at, "opening_at": opening_at,
                "probabilities": probabilities, "signal": signal,
                "effective_signal": effective_signal, "hold_reasons": reasons,
                "opening_price": opening_price, **step,
            }
            equity = cash if shares == 0 else (
                None if closing_price is None else cash + shares * closing_price
            )
            mark = {
                "date": day, "closing_price": closing_price, "cash": cash,
                "shares": shares, "equity": equity,
                "reason": "missing_close" if equity is None else None,
            }
            self._db.execute(
                "INSERT INTO s113_receipts VALUES (?, ?, ?, ?)",
                (day, decision_id, submission, s112.canonical(receipt)),
            )
            self._db.execute(
                "INSERT INTO s113_marks VALUES (?, ?)", (day, s112.canonical(mark)),
            )
            return {"receipt": receipt, "mark": mark}

    def drawdown(self):
        """Measure drawdown from initial cash and daily closing equity."""
        marks = [json.loads(row[1]) for row in self._rows()]
        peak, worst = INITIAL_CASH, 0.0
        missing_dates = []
        for mark in marks:
            equity = mark["equity"]
            if equity is None:
                missing_dates.append(mark["date"])
                continue
            peak = max(peak, equity)
            worst = max(worst, 100 * (1 - equity / peak))
        reasons = []
        if missing_dates:
            reasons.append({"reason": "missing_close", "dates": missing_dates})
        if len(marks) < len(SESSION_DATES):
            reasons.append({"reason": "incomplete_sessions", "dates": list(SESSION_DATES[len(marks):])})
        return {
            "max_drawdown_pct": None if reasons else worst,
            "known_only_reference_pct": worst,
            "reasons": reasons,
        }
