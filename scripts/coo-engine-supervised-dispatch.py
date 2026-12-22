"""Bounded supervised pilot: import one new owner-approved assignment and sync receipts.

Not an unattended scheduler. Does not start the broker or run a bot. Automatic
new intake beyond this attended window requires cloud revocation/lease checks.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
from contextlib import closing
import time

def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

dispatch = load("supervised_dispatch_adapter", "coo-engine-dispatch.py")
sync = load("supervised_receipt_sync", "coo-engine-receipt-sync.py")

def choose(data, now, started_at, recipient):
    items = data.get("assignments") if isinstance(data, dict) and set(data)=={"assignments"} else None
    if not isinstance(items, list) or len(items)>10:
        raise ValueError("Invalid poll response")
    for item in items:
        dispatch.validate(item, now)
    if len({item["id"] for item in items}) != len(items):
        raise ValueError("Repeated assignment ID")
    # Old and future-dated approvals are never newly imported.
    candidates = [x for x in items if x["recipient"]==recipient and started_at<x["approved_at"]<=now]
    if len(candidates)>1:
        raise ValueError("Multiple new assignments; select one manually")
    return candidates[0] if candidates else None

def import_fresh(ledger, call, now, started_at, recipient, empty):
    first=choose(call("/poll",{}),now,started_at,recipient)
    if first is None:
        return None
    if not empty():
        raise ValueError("Another handoff is pending; no new import")
    second=choose(call("/poll",{}),now,started_at,recipient)
    if second!=first or not empty():
        raise ValueError("Approval changed or local handoff exists; no import")
    receipt=dispatch.import_one(ledger,first,now)
    ack=call("/receipt",receipt)
    if ack!={"recorded":True,"id":receipt["id"],"event_id":receipt["event_id"]}:
        raise ValueError("Unconfirmed receipt; inspect existing ledger before restart")
    return receipt["id"]

def run(root, args, token):
    ledger=dispatch.ledger_for(root)
    from config.settings import Settings
    configured=Path(Settings.for_project().sqlite_database_file)
    if not configured.is_absolute():
        configured=root/configured
    configured=configured.resolve(strict=True)
    def empty():
        with closing(sqlite3.connect(configured.as_uri()+"?mode=ro",uri=True)) as db:
            stop=db.execute("SELECT value FROM engine_state WHERE key='emergency_stop'").fetchone()
            if stop==("1",):
                return False
            return db.execute("SELECT count(*) FROM worker_handoffs WHERE approval_status='approved' AND execution_status IN ('offered','claimed','acknowledged','in_progress')").fetchone()[0]==0
    if not empty():
        raise ValueError("Existing handoff or emergency stop; no supervised intake")
    def call(path,payload):
        return dispatch.request(dispatch.APPROVED_ORIGIN,token,path,payload)
    started=int(time.time())
    deadline=time.monotonic()+args.seconds
    accepted=None
    print("Waiting for ONE new owner approval in selected department.",flush=True)
    while time.monotonic()<deadline:
        # Reload the initialized ledger and check the real emergency stop every cycle.
        ledger=dispatch.ledger_for(root)
        if accepted is None:
            accepted=import_fresh(ledger,call,int(time.time()),started,args.department,empty)
            if accepted:
                print(json.dumps({"imported":accepted}),flush=True)
        else:
            result=sync.cycle(ledger,call,int(time.time()),apply=True)
            print(json.dumps(result,separators=(",",":")),flush=True)
            if any(x["id"]==accepted and x["state"] in ("completed","blocked","failed") for x in result["synced"]):
                print("Terminal receipt verified. Supervised intake stopped.",flush=True)
                return
        remain=deadline-time.monotonic()
        if remain>0:
            time.sleep(min(15,remain))
    print("Supervised intake window ended. No automatic restart.",flush=True)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--engine-root",required=True,type=Path)
    p.add_argument("--department",choices=sorted(dispatch.DEPARTMENTS),required=True)
    p.add_argument("--seconds",type=int,default=600)
    p.add_argument("--supervised",action="store_true",required=True)
    args=p.parse_args()
    if not 1<=args.seconds<=600:
        p.error("Supervised window must be at most 600 seconds")
    token=os.environ.pop("BRUA1_COO_DISPATCH_TOKEN","")
    if not dispatch.TOKEN.fullmatch(token):
        p.error("Dedicated dispatch credential required")
    root=args.engine_root.resolve(strict=True)
    lock=root/"coo-supervised-dispatch.lock"
    fd=os.open(lock,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    try:
        os.close(fd)
        run(root,args,token)
    finally:
        lock.unlink(missing_ok=True)

if __name__=="__main__":
    try:
        main()
    except KeyboardInterrupt:
        raise SystemExit("Supervised intake stopped.") from None
    except Exception as err:
        raise SystemExit("Supervised intake stopped ("+type(err).__name__+").") from None
