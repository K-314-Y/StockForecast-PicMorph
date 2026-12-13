"""Prediction worker. Its only price input is the observed history on stdin."""
import hashlib
from functools import partial
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "game_runtime")]
from challenge import INITIAL_COINS, forecast_decision
from engine import python_source
from model_record import model_from_record
from v7.functional_furniture import adjust_probabilities, tilt_for


def forecast(actors, history, interval, market, furniture=None, industry=None):
    tilt = tilt_for(furniture, history, industry)
    adjust = partial(adjust_probabilities, tilt=tilt) if tilt else None
    rows = []
    for actor in actors:
        model = model_from_record(actor["parameters"])
        probabilities, direction, signal = forecast_decision(model, history, adjust=adjust)
        model_id = hashlib.sha256(python_source(model).encode()).hexdigest()
        rows.append(dict(characterId=actor["id"], name=actor["name"], revision=actor["revision"],
                         modelId=model_id, decisionId=interval + "/" + actor["id"],
                         direction=direction, probabilities=probabilities, signal=signal,
                         marketKey=market, targetDate=interval))
    result = dict(comparisonId=interval, marketKey=market, targetDate=interval,
                  referenceClose=history[-1], initialCapital=INITIAL_COINS, readings=rows)
    if furniture is not None:
        result["functionalFurniture"] = dict(id=furniture, tilt=tilt)
    return result


if __name__ == "__main__":
    print(json.dumps(forecast(**json.load(sys.stdin)), allow_nan=False))
