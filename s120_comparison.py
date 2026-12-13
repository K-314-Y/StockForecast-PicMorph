"""Compare immutable completed S119-format ledgers in this S120 profile."""
from contextlib import closing
from hashlib import sha256
import json
import re
import sqlite3
import sys
from pathlib import Path

from s115_ledger import INITIAL_CASH, SESSION_DATES, s112
from s115_practice import ReadOnlyLedger, SCENARIOS


def completed_groups(directory):
    groups = {}
    for path in sorted(directory.glob("*.sqlite3")):
        if not re.fullmatch(r"[0-9a-f]{32}", path.stem) or path.is_symlink():
            continue
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            db.execute("BEGIN")
            # A start interrupted before schema creation has no completed run.
            if not db.execute("SELECT 1 FROM sqlite_master WHERE name='s119_start'").fetchone():
                continue
            ledger = ReadOnlyLedger(db)
            rows = ledger.history()
            if tuple(row["mark"]["date"] for row in rows) != SESSION_DATES:
                continue
            (scenario,) = db.execute("SELECT scenario FROM s115_scenario").fetchone()
            (metadata,) = db.execute("SELECT metadata FROM s119_start").fetchone()
            (model_id,) = db.execute("SELECT model_id FROM s115_model_pin WHERE singleton=1").fetchone()
            if scenario not in SCENARIOS or any(row["receipt"]["model_id"] != model_id for row in rows):
                continue
            # Include actual inputs (dates, snapshot, history and prices) in the
            # group identity. Only the per-run model differs between submissions.
            inputs = []
            for (blob,) in db.execute("SELECT submission FROM s113_receipts ORDER BY date"):
                submission = json.loads(blob)
                del submission["decision"]["model_id"]
                inputs.append(submission)
            market_id = sha256(s112.canonical(inputs)).hexdigest()
            # S119's ledger always opens with this fixed cash and zero shares.
            group = groups.setdefault((scenario, market_id, INITIAL_CASH), {
                "scenario": scenario, "market_id": market_id, "initial_cash": INITIAL_CASH, "runs": [],
            })
            equity = rows[-1]["mark"]["equity"]
            group["runs"].append({
                "run": path.stem, "character": json.loads(metadata)["character"], "model_id": model_id,
                "equity": equity, "profit": None if equity is None else equity - INITIAL_CASH,
                "drawdown": ledger.drawdown()["max_drawdown_pct"],
            })
    return {"groups": list(groups.values())}


if __name__ == "__main__":
    print(json.dumps(completed_groups(Path(sys.argv[1])), allow_nan=False))
