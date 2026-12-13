"""Register user-supplied, browser-normalized 6-frame PNG parts in the private local catalog.

Fixed in-memory JSON protocol; no user-controlled paths, shell or overwrite.
Registered artwork is private to this Linux computer. No model or XP writes.
"""
import base64
import binascii
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import sys
import uuid
from itertools import islice

from character_parts import (
    ROOT, WIDTH, HEIGHT, FRAMES, MAX_FILE, MAX_MANIFEST, MAX_CHARACTERS,
    PARTS, STAGING, PartsError, directory, clear_staging, publish,
    move_exclusive, json_bytes, digest
)

ENGINE = "user-png"
MODEL = "creature-lab-user-png-v1"
PROVENANCE = "User-supplied local PNG parts, normalized in the browser."
MAX_REQUEST = 15 * 1024 * 1024
APPEARANCE = {"schema_version": 1, "frames": FRAMES}
NAME = re.compile(r"^[^\x00-\x1f\x7f-\x9f]{1,16}$")
B64 = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")


def read_payload(stream):
    raw = stream.readline(MAX_REQUEST + 1)
    if not raw.endswith(b"\n") or len(raw) > MAX_REQUEST or stream.read(1):
        raise PartsError("Upload request must be bounded JSON.")
    try:
        value = json.loads(raw)
    except (ValueError, RecursionError):
        raise PartsError("Invalid PNG upload JSON.")
    if not isinstance(value, dict) or set(value) not in ({"name", "parts"}, {"name", "parts", "room"}):
        raise PartsError("PNG upload must specify name and four parts.")
    name = value["name"]
    if (not isinstance(name, str) or not NAME.fullmatch(name)
            or not name.strip() or name != name.strip()):
        raise PartsError("Invalid PNG character name.")
    if not isinstance(value["parts"], dict) or set(value["parts"]) != set(PARTS):
        raise PartsError("Four PNG parts are required.")
    return value


def decode_part(name, value):
    if not isinstance(value, str) or len(value) > 720000 or not B64.fullmatch(value):
        raise PartsError("Invalid PNG part encoding.")
    try:
        data = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        raise PartsError("Invalid PNG part encoding.")
    if not 0 < len(data) <= MAX_FILE:
        raise PartsError("PNG part exceeds size limit.")
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise PartsError("Only PNG parts are accepted.")
    from PIL import Image
    try:
        image = Image.open(io.BytesIO(data))
        if (image.format != "PNG" or image.mode != "RGBA" or
                image.size != (WIDTH * FRAMES, HEIGHT)):
            raise PartsError("PNG must be RGBA and 1152 x 208 pixels.")
        image.load()
        if name != "body" and image.getextrema()[3][0] == 255:
            raise PartsError("Face PNGs must have transparent background.")
    except (OSError, SyntaxError, ValueError, EOFError) as error:
        raise PartsError("PNG image is invalid.") from error
    return data


def room_png(value, limit, canvas=None):
    from PIL import Image
    if not isinstance(value, str) or len(value) > 4 * ((limit + 2) // 3):
        raise ValueError("Room image too large")
    data = base64.b64decode(value, validate=True)
    if len(data) > limit:
        raise ValueError("Room image too large")
    if (data[:8] != b"\x89PNG\r\n\x1a\n" or len(data) < 33
            or int.from_bytes(data[16:20], "big") * int.from_bytes(data[20:24], "big") > 6 * 1024 ** 2):
        raise ValueError("Invalid room PNG header")
    with Image.open(io.BytesIO(data), formats=["PNG"]) as image:
        if (image.width * image.height > 6 * 1024 ** 2 or image.n_frames != 1
                or (canvas and image.size != tuple(canvas))):
            raise ValueError("Invalid room PNG geometry")
        image.verify()
    with Image.open(io.BytesIO(data)) as image:
        image.load()
    return data


def room_assets(room, identifier):
    if not isinstance(room, dict) or not isinstance(room.get("filename"), str):
        raise PartsError("Room requires an original PNG")
    original = room_png(room.get("original"), 5 * 1024 ** 2)
    assets = {"room-original.png": original}
    info = {"generated_id": identifier, "sha256": digest(original)}
    try:
        motion = room["motion"]
        spec = motion["manifest"]
        if (set(spec) != {"version", "kind", "original", "canvas", "anchor", "idle", "movement"}
                or type(spec["version"]) is not int or spec["version"] != 1 or spec["kind"] != "hop"
                or spec["original"] != {"file": room["filename"], "sha256": info["sha256"]}
                or spec["canvas"] != [96, 96] or spec["anchor"] != [48, 80]
                or any(type(n) is not int for n in spec["canvas"] + spec["anchor"])
                or len(spec["idle"]) != 2 or len(spec["movement"]) != 4
                or not isinstance(motion["frames"], list) or len(motion["frames"]) != 6
                or original[16:24] != b"\x00\x00\x00\x60" * 2):
            raise ValueError("Invalid motion declaration")
        frames = {}
        names = {room["filename"]}
        hashes = []
        for index, (entry, value) in enumerate(zip(spec["idle"] + spec["movement"], motion["frames"])):
            if (set(entry) != {"file", "sha256"} or entry["file"] in names
                    or not re.fullmatch(r"[A-Za-z0-9_-]{1,96}\.png", entry["file"])):
                raise ValueError("Invalid motion filename")
            data = room_png(value, MAX_FILE, spec["canvas"])
            if digest(data) != entry["sha256"]:
                raise ValueError("Invalid motion identity")
            names.add(entry["file"])
            hashes.append(entry["sha256"])
            frames[f"room-frame-{index}.png"] = data
        info["motion"] = {"generated_id": identifier, "kind": "hop", "hashes": hashes}
        assets.update(frames)
    except (KeyError, IndexError, TypeError, ValueError, OSError, SyntaxError, EOFError):
        pass
    return info, assets


def upload_files(payload, identifier):
    name = payload["name"]
    images = {key: decode_part(key, value) for key, value in payload["parts"].items()}
    files = {}
    for key, image in images.items():
        files[PARTS[key]] = {
            "bytes": len(image), "sha256": digest(image),
            "width": WIDTH * FRAMES, "height": HEIGHT, "frames": FRAMES,
        }
    manifest = {
        "schema_version": 1, "generated_id": identifier, "name": name,
        "engine": ENGINE, "model": MODEL,
        "source_provenance": PROVENANCE,
        "layout": {
            "frames": FRAMES, "columns": FRAMES, "rows": 1,
            "cell_width": WIDTH, "cell_height": HEIGHT,
        },
        "files": files,
    }
    assets = {}
    if "room" in payload:
        manifest["room"], assets = room_assets(payload["room"], identifier)
    demo = {
        "generated_id": identifier, "name": name, "engine": ENGINE,
        "model": MODEL, "visibility": "local_only",
        "browser_auto_link": False,
    }
    return {
        **assets,
        **{PARTS[key]: image for key, image in images.items()},
        "manifest.json": json_bytes(manifest),
        "demo.json": json_bytes(demo),
    }


def register(payload):
    identifier = "cp_" + uuid.uuid4().hex
    assets = upload_files(payload, identifier)
    # Reuse the same dirfd / no-follow / exclusive publish discipline as the MCP generator.
    with directory(ROOT / "local_state", create=True) as state:
        with directory("character_parts", state, create=True) as root:
            import fcntl
            try:
                fcntl.flock(root, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise PartsError("Character storage is busy.")
            clear_staging(root)
            with os.scandir(root) as entries:
                if len(list(islice(entries, MAX_CHARACTERS))) >= MAX_CHARACTERS:
                    raise PartsError("Local character storage is full.")
            os.mkdir(STAGING, mode=0o700, dir_fd=root)
            try:
                with directory(STAGING, root) as folder:
                    for filename, data in assets.items():
                        limit = (MAX_MANIFEST if filename.endswith(".json") else
                                 5 * 1024 ** 2 if filename == "room-original.png" else MAX_FILE)
                        publish(folder, filename, data, limit)
                move_exclusive(root, STAGING, identifier)
                os.fsync(root)
            finally:
                clear_staging(root)
            return {"generated_id": identifier, "name": payload["name"], "engine": ENGINE,
                    "registered": True}


if __name__ == "__main__":
    try:
        os.umask(0o077)
        if sys.argv[1:] != ["register_upload"]:
            raise PartsError("Unsupported PNG operation.")
        result = register(read_payload(sys.stdin.buffer))
        print(json.dumps({"result": result}, ensure_ascii=True))
    except PartsError as error:
        print(json.dumps({"error": str(error)}))
    except (KeyError, TypeError, ValueError):
        print(json.dumps({"error": "Invalid PNG upload input."}))
    except (OSError, ImportError):
        print(json.dumps({"error": "PNG upload storage is unavailable."}))
