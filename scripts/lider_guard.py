"""Shared, non-secret backoff for serialized catalog and search workflows."""

import json
import os
import time
from email.utils import parsedate_to_datetime
from pathlib import Path


def _path():
    value = os.getenv("LIDER_GUARD_FILE")
    return Path(value) if value else None


def _state(path):
    return json.loads(path.read_text(encoding="utf8")) if path.exists() else {}


def paused():
    if os.getenv("LIDER_GUARD_UNAVAILABLE") == "true":
        return True
    path = _path()
    return bool(path and _state(path).get("until", 0) > time.time())


def _retry_seconds(value, now):
    if not value:
        return 0
    try:
        return max(0, int(value))
    except ValueError:
        try:
            return max(0, int(parsedate_to_datetime(value).timestamp() - now) + 1)
        except (TypeError, ValueError, OverflowError):
            return 0


def record_response(status, retry_after=None):
    path = _path()
    if not path:
        return
    now = int(time.time())
    state = _state(path)
    failures = state.get("failures", 0)
    wait = 15 * 60
    if status in (403, 412, 429):
        failures = min(4, failures + 1)
        wait = max(min(24, 2 ** (failures + 1)) * 3600, _retry_seconds(retry_after, now))
    elif 200 <= status < 300:
        failures = 0
    until = max(state.get("until", 0), now + wait)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"until": until, "failures": failures}), encoding="utf8")
    tmp.replace(path)


if __name__ == "__main__":
    allowed = not paused()
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf8") as out:
        print(f"ready={str(allowed).lower()}", file=out)
    if not allowed:
        print("Lider rotation skipped before network access to store: shared cooldown")
