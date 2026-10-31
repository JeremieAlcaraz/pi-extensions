"""Command-line probe for the daemon loopback health endpoint."""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request


def main() -> None:
    host = os.environ.get("PI_TELEGRAM_HEALTH_HOST", "127.0.0.1")
    port = int(os.environ.get("PI_TELEGRAM_HEALTH_PORT", "8765"))
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/healthz", timeout=3) as response:
            payload = json.loads(response.read())
    except (OSError, ValueError, urllib.error.URLError) as exc:
        print(f"pi-telegram healthcheck failed: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
    print(json.dumps(payload, ensure_ascii=False, sort_keys=True))
    if payload.get("status") != "ok":
        raise SystemExit(1)


if __name__ == "__main__":
    main()
