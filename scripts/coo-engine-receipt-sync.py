"""Bounded, opt-in receipt sync. Never imports or claims new tasks."""
import argparse
import json
import os
from pathlib import Path
import time

import importlib.util
_spec=importlib.util.spec_from_file_location("coo_engine_dispatch", Path(__file__).with_name("coo-engine-dispatch.py"))
dispatch=importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dispatch)

def cycle(ledger, call, now, *, apply=False):
    data = call("/poll", {})
    items = data.get("assignments") if isinstance(data, dict) and set(data)=={"assignments"} else None
    if not isinstance(items, list) or len(items)>10:
        raise ValueError("Invalid poll response")
    for item in items:
        dispatch.validate(item, now)
    if len({item["id"] for item in items}) != len(items):
        raise ValueError("Repeated assignment ID")
    result = {"synced": [], "not_imported": [], "preview": []}
    for item in items:
        receipt = dispatch.import_one(ledger, item, now, allow_import=False)
        if receipt is None:
            result["not_imported"].append(item["id"])
            continue
        if not apply:
            result["preview"].append(receipt)
            continue
        reply = call("/receipt", receipt)
        if reply != {"recorded": True, "id": receipt["id"], "event_id": receipt["event_id"]}:
            raise ValueError("Unconfirmed receipt")
        result["synced"].append(receipt)
    return result

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--engine-root", required=True, type=Path)
    p.add_argument("--sync-existing", action="store_true")
    p.add_argument("--seconds", type=int, default=60)
    p.add_argument("--interval", type=int, default=15)
    args = p.parse_args()
    if not 1 <= args.seconds <= 600 or not 15 <= args.interval <= 120:
        p.error("Run for up to 600 seconds, polling no faster than 15 seconds.")
    token = os.environ.pop("BRUA1_COO_DISPATCH_TOKEN", "")
    if not dispatch.TOKEN.fullmatch(token):
        p.error("Dedicated dispatch credential required")
    root = args.engine_root.resolve(strict=True)
    deadline = time.monotonic() + args.seconds
    def call(path, payload):
        return dispatch.request(dispatch.APPROVED_ORIGIN, token, path, payload)
    while True:
        # Reload and check emergency stop at every cycle. No broker is started.
        ledger = dispatch.ledger_for(root)
        result = cycle(ledger, call, int(time.time()), apply=args.sync_existing)
        print(json.dumps(result, separators=(",", ":")), flush=True)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(args.interval, remaining))
        if time.monotonic() >= deadline:
            break

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        raise SystemExit("Receipt sync stopped.") from None
    except Exception as err:
        raise SystemExit("Receipt sync stopped (" + type(err).__name__ + ").") from None
