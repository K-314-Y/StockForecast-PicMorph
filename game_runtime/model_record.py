"""Decode the engine model stored by the local game."""
from engine import Model, PLUGIN_IDS


def model_from_record(data: dict) -> Model:
    if type(data) is not dict or set(data) != {
        "fast_window", "slow_window", "risk_fraction", "plugin_weights", "plugin_strengths"
    }:
        raise ValueError("invalid_model_structure")
    weights, strengths = data["plugin_weights"], data["plugin_strengths"]
    if (type(weights) is not dict or set(weights) != set(PLUGIN_IDS)
            or type(strengths) is not dict or set(strengths) != set(PLUGIN_IDS)):
        raise ValueError("invalid_model_plugins")
    return Model(
        data["fast_window"], data["slow_window"], data["risk_fraction"],
        tuple(weights[k] for k in PLUGIN_IDS),
        tuple(strengths[k] for k in PLUGIN_IDS),
    )
