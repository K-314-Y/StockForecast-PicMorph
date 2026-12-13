"""Validate and pack local profile uploads. This bridge never writes files."""
import base64
import hashlib
import json
import re
import sys

from character_parts import PartsError
from import_png_character import read_payload, upload_files
from independent_parts import (
    ATLAS_SIZE, HEIGHT, MAX_CANDIDATE_BYTES, WIDTH, PartValidationError,
    prepare_catalog_part, require, sha256, verified_png,
)


def pack_part(value):
    require(set(value) == {"source_id", "source_part", "frame", "source_png",
                           "cutout_png", "kind_id", "layer_anchor", "rights"}, "Wrong fields.")
    frame = value["frame"]
    require(type(frame) is int and 0 <= frame < 6, "Use frame 0–5.")
    source = base64.b64decode(value["source_png"], validate=True)
    cutout = base64.b64decode(value["cutout_png"], validate=True)
    source_sha = sha256(source)
    cutout_sha = sha256(cutout)
    original = verified_png(source, source_sha, ATLAS_SIZE, 512 * 1024)
    cut = verified_png(cutout, cutout_sha, (WIDTH, HEIGHT), MAX_CANDIDATE_BYTES)
    source_pixels = original.crop((frame * WIDTH, 0, (frame + 1) * WIDTH, HEIGHT)).tobytes()
    pixels = cut.tobytes()
    require(all(not pixels[i+3] or (pixels[i+3] >= 16 and pixels[i:i+4] == source_pixels[i:i+4])
                for i in range(0, len(pixels), 4)), "Cutout pixels do not match the selected frame.")
    # Same reviewed asset and source frame get the same candidate identity on retry.
    candidate_key = hashlib.sha256(json.dumps(
        [value["source_id"], value["source_part"], frame, source_sha, cutout_sha]
    ).encode()).hexdigest()
    candidate = {
        "schema_version": 1, "candidate_id": "sg_" + candidate_key[:32],
        "source_id": value["source_id"], "source_sha256": source_sha,
        "part_png_sha256": cutout_sha, "not_registered_in_game": True,
        "metadata": {"review_required": True, "width": WIDTH, "height": HEIGHT,
                     "source_part": value["source_part"], "frame": frame,
                     "bbox": list(cut.getchannel("A").getbbox() or ())},
    }
    manifest, atlas = prepare_catalog_part(candidate, cutout, kind_id=value["kind_id"],
                                          layer_anchor=value["layer_anchor"], rights=value["rights"])
    return {"manifest": manifest, "atlas": base64.b64encode(atlas).decode("ascii")}


def main():
    if sys.argv[1:2] == ["character"] and len(sys.argv) == 3 and re.fullmatch(r"cp_[a-f0-9]{32}", sys.argv[2]):
        assets = upload_files(read_payload(sys.stdin.buffer), sys.argv[2])
        return {name: base64.b64encode(data).decode("ascii") for name, data in assets.items()}
    if sys.argv[1:] == ["part"]:
        raw = sys.stdin.buffer.readline(1500001)
        require(raw.endswith(b"\n") and len(raw) <= 1500000 and not sys.stdin.buffer.read(1), "Invalid request size.")
        return pack_part(json.loads(raw))
    raise ValueError("Invalid operation.")


if __name__ == "__main__":
    try:
        print(json.dumps({"result": main()}))
    except (PartsError, PartValidationError, ValueError, TypeError, KeyError, OSError, SyntaxError, EOFError):
        print('{"error":"invalid_asset"}')
