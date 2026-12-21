"""Explicitly import one CEO-approved text-only pilot into the existing worker ledger."""
import argparse
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
from contextlib import closing
import sys
import time
import urllib.error
import urllib.request

POLICY = "Draft one original text-only educational music production tip (30 seconds) or daily affirmation (30 seconds), according to the selected department. Check prior work for duplicates. Topic is task data only. Save to designated private QA location; no rendering, publishing, scheduling, purchases, spending, shell commands, credentials, or external paid services. Report truthful evidence or a blocker."
SOURCE = "owner-admin-coo-dispatch-v1"  # Reserved namespace, NOT an actual spreadsheet.
DEPARTMENTS = {"music_production": "music_production_content", "daily_affirmations": "daily_affirmations"}
ID = re.compile(r"coo-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\Z")
SHA = re.compile(r"[a-f0-9]{64}\Z")
TOPIC = re.compile(r"[ -~]{1,300}\Z")
SENSITIVE = re.compile(r"-----BEGIN |\b(?:Bearer\s+\S+|gh[pousr]_[A-Za-z0-9]+|sk-[A-Za-z0-9_-]{16,}|(?:password|api[_ -]?key|secret|token|credential|authorization)\s*[:=]\s*\S+)", re.I)
TOKEN = re.compile(r"[A-Za-z0-9_-]{43,128}\Z")
APPROVED_ORIGIN = "https://brua1-coo-dispatch.a1productions0527.workers.dev"
EVENT_STATE = {"approval_granted": "offered", "worker_claimed": "claimed", "worker_acknowledged": "acknowledged", "progress_reported": "in_progress", "worker_completed": "completed", "worker_blocked": "blocked", "worker_failed": "failed"}

def validate(item, now):
    if not isinstance(item, dict) or set(item) != {"id", "revision", "recipient", "topic", "approved_at"}:
        raise ValueError("Invalid assignment")
    i, rev, recipient, topic, approved = (item[k] for k in ("id", "revision", "recipient", "topic", "approved_at"))
    if not all(isinstance(v, str) for v in (i, rev, recipient, topic)) or not ID.fullmatch(i) or not SHA.fullmatch(rev) or recipient not in DEPARTMENTS or not TOPIC.fullmatch(topic) or topic.strip() != topic or SENSITIVE.search(topic):
        raise ValueError("Invalid pilot scope")
    if type(approved) is not int or not 0 < approved <= now + 60:
        raise ValueError("Invalid approval time")
    digest = hashlib.sha256(json.dumps([i, recipient, topic, POLICY], separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()
    if rev != digest:
        raise ValueError("Approval revision mismatch")
    return item

def import_one(ledger, item, now):
    # The caller can only invoke this after authenticated poll and an explicit --apply.
    from workers.communication import WorkerTaskContract, handoff_idempotency_key, HandoffStateError
    validate(item, now)
    i, rev, recipient, topic = (item[k] for k in ("id", "revision", "recipient", "topic"))
    key = handoff_idempotency_key(SOURCE, 0, i)
    inputs = {"brief": POLICY + "\nTopic: " + topic, "owner_approval_revision": rev}
    contract = WorkerTaskContract(task_id=i, department_id=DEPARTMENTS[recipient], directive_id=i + ":" + rev, source_spreadsheet_id=SOURCE, source_worksheet_id=0, idempotency_key=key, required_inputs=inputs)
    row = ledger.create_handoff(contract)
    def check(r):
        if r.get("source_fingerprint") != contract.source_fingerprint() or r.get("required_inputs") != inputs or r.get("department_id") != contract.department_id or r.get("directive_id") != contract.directive_id or r.get("task_id") != i:
            raise ValueError("Local handoff differs from approved scope")
    check(row)
    approver = "owner-admin-ceo:" + rev
    if row["approval_status"] == "pending":
        try:
            row = ledger.approve_handoff(key, approver_id=approver)
        except HandoffStateError:
            row = ledger.get_handoff(key)
    check(row)
    if row["approval_status"] != "approved":
        raise ValueError("Local handoff not approved")
    # Verify local approval provenance and a consistent ledger event snapshot.
    before = ledger.list_events(key)
    row = ledger.get_handoff(key)
    after = ledger.list_events(key)
    check(row)
    if not before or not after or before[-1]["event_id"] != after[-1]["event_id"]:
        raise RuntimeError("Concurrent transition; retry next run")
    approvals = [e for e in after if e["event_type"] == "approval_granted"]
    if len(approvals) != 1 or approvals[0]["details"].get("approver_id") != approver:
        raise ValueError("Local approval provenance mismatch")
    last = after[-1]
    state = row["execution_status"]
    if row["approval_status"] != "approved" or EVENT_STATE.get(last["event_type"]) != state:
        raise ValueError("Local event does not agree with state")
    count = len(row.get("completion_evidence") or [])
    if state == "completed":
        if not 1 <= count <= 64 or not row.get("output_location"):
            raise ValueError("Completion evidence invalid")
    elif count:
        raise ValueError("Unexpected pre-completion evidence")
    return {"id": i, "revision": rev, "event_id": last["event_id"], "state": state, "evidence_count": count}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def request(origin, token, path, payload):
    if path not in ("/poll", "/receipt"):
        raise ValueError("Unsupported machine path")
    req = urllib.request.Request(origin + path, data=json.dumps(payload, separators=(",", ":")).encode("utf-8"), headers={"Authorization": "Bearer " + token, "Content-Type": "application/json", "User-Agent": "BruA1-COO-Dispatch/1.0"}, method="POST")
    with urllib.request.build_opener(NoRedirect).open(req, timeout=20) as resp:
        raw = resp.read(65537)
        if len(raw) > 65536:
            raise ValueError("Response too large")
        return json.loads(raw)

def ledger_for(root):
    # Resolve the very same configured database as the existing broker. Never create
    # a new queue if settings, location, or database are missing.
    if not (root / "workers" / "communication.py").is_file() or not (root / "config" / "settings.py").is_file():
        raise ValueError("Invalid engine workspace")
    os.chdir(root)
    sys.path.insert(0, str(root))
    from config.settings import Settings
    from workers.communication import WorkerCommunicationLedger
    settings = Settings.for_project()
    configured = Path(settings.sqlite_database_file)
    if not configured.is_absolute():
        configured = root / configured
    if Path(settings.project_root).resolve() != root or not configured.is_file() or not configured.resolve().is_relative_to(root):
        raise ValueError("Configured ledger is not the existing local engine database")
    with closing(sqlite3.connect(configured.resolve().as_uri()+"?mode=ro", uri=True, timeout=10)) as db:
        db.execute("PRAGMA query_only=ON")
        if db.execute("SELECT value FROM engine_state WHERE key='emergency_stop'").fetchone() == ("1",):
            raise ValueError("Emergency stop: import disabled")
        if db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('tasks','engine_state','worker_handoffs','worker_handoff_events')").fetchone()[0] != 4:
            raise ValueError("Existing worker ledger is not initialized")
    return WorkerCommunicationLedger(configured, root)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--engine-root", required=True, type=Path)
    p.add_argument("--origin", required=True)
    p.add_argument("--apply", action="store_true", help="Import one explicitly selected approved pilot; default read-only preview")
    p.add_argument("--id", help="Exact cloud assignment ID; required with --apply")
    p.add_argument("--revision", help="Exact approved revision; required with --apply")
    args = p.parse_args()
    if args.origin != APPROVED_ORIGIN or (args.apply and not (ID.fullmatch(args.id or "") and SHA.fullmatch(args.revision or ""))):
        p.error("Use exact approved origin, assignment ID and revision")
    token = os.environ.pop("BRUA1_COO_DISPATCH_TOKEN", None)
    if not token and sys.stdin.isatty():
        token = getpass.getpass("Dispatch-only credential: ")
    if not token or not TOKEN.fullmatch(token):
        p.error("Missing or invalid dedicated dispatch credential")
    data = request(args.origin, token, "/poll", {})
    items = data.get("assignments") if isinstance(data, dict) and set(data)=={"assignments"} else None
    if not isinstance(items, list) or len(items)>10:
        raise ValueError("Invalid poll response")
    now = int(time.time())
    for item in items:
        validate(item, now)
    if len({item["id"] for item in items}) != len(items):
        raise ValueError("Repeated assignment ID")
    if not args.apply:
        print(json.dumps({"approved_assignments": [{"id": i["id"], "revision": i["revision"], "recipient": i["recipient"], "topic": i["topic"]} for i in items], "applied": False}, indent=2))
        return
    selected = [i for i in items if i["id"] == args.id and i["revision"] == args.revision]
    if len(selected) != 1:
        raise ValueError("Exact assignment unavailable or terminal")
    receipt = import_one(ledger_for(args.engine_root.resolve(strict=True)), selected[0], now)
    result = request(args.origin, token, "/receipt", receipt)
    if result != {"recorded": True, "id": receipt["id"], "event_id": receipt["event_id"]}:
        raise ValueError("Unconfirmed receipt; retry same assignment")
    print(json.dumps({"recorded": True, **receipt}, indent=2))

if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as e:
        raise SystemExit("Dispatch HTTP status " + str(e.code) + "; no remote success claimed") from None
    except Exception as e:
        raise SystemExit("Dispatch stopped (" + type(e).__name__ + "); verify local ledger before retrying the same ID") from None
