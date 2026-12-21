"""Offline adapter test using the installed engine's real ledger against a temporary database."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import sqlite3
from contextlib import closing
import sys
import tempfile
import time

def run(engine_root):
    root = Path(engine_root).resolve(strict=True)
    sys.path.insert(0, str(root))
    from workers.communication import WorkerCommunicationLedger, CompletionEvidence
    spec = importlib.util.spec_from_file_location("dispatch_adapter", Path(__file__).with_name("coo-engine-dispatch.py"))
    adapter = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(adapter)
    now = int(time.time())
    item = {"id": "coo-12345678-1234-4123-8123-123456789abc", "recipient": "music_production", "topic": "Offline fixture only", "approved_at": now}
    item["revision"] = hashlib.sha256(json.dumps([item["id"], item["recipient"], item["topic"], adapter.POLICY], separators=(",", ":")).encode()).hexdigest()
    with tempfile.TemporaryDirectory(prefix="coo-dispatch-test-") as directory:
        isolated = Path(directory)
        database = isolated / "fixture.sqlite3"
        with closing(sqlite3.connect(database)) as db:
            db.executescript("CREATE TABLE tasks(id TEXT,idempotency_key TEXT); CREATE TABLE engine_state(key TEXT PRIMARY KEY,value TEXT);")
        ledger = WorkerCommunicationLedger(database, isolated)
        def must_fail(call):
            try:
                call()
            except ValueError:
                return
            raise AssertionError("Invalid assignment accepted")
        must_fail(lambda: adapter.import_one(ledger, {**item, "revision": "a"*64}, now))
        must_fail(lambda: adapter.import_one(ledger, {**item, "recipient": "publishing"}, now))
        first = adapter.import_one(ledger, item, now)
        assert first["state"] == "offered"
        assert adapter.import_one(ledger, item, now) == first
        assert ledger.claim_next_handoff(department_id="daily_affirmations", worker_id="fixture-wrong") is None
        task = ledger.claim_next_handoff(department_id="music_production_content", worker_id="fixture-music")
        assert task["task_id"] == item["id"]
        key = task["idempotency_key"]
        assert ledger.claim_next_handoff(department_id="music_production_content", worker_id="fixture-music") is None
        assert adapter.import_one(ledger, item, now)["state"] == "claimed"
        ledger.acknowledge(key, worker_id="fixture-music")
        ledger.report_progress(key, worker_id="fixture-music", progress_percent=50, message="Offline fixture")
        progress = adapter.import_one(ledger, item, now)
        assert progress["state"] == "in_progress" and progress["event_id"] > first["event_id"]
        ledger.complete_handoff(key, worker_id="fixture-music", completion_evidence=(CompletionEvidence("text_fixture","file:///fixture.md","b"*64),), output_location="file:///fixture.md")
        done = adapter.import_one(ledger, item, now)
        assert done["state"] == "completed" and done["evidence_count"] == 1
        assert adapter.import_one(ledger, item, now) == done
        assert len([e for e in ledger.list_events(key) if e["event_type"] == "approval_granted"]) == 1
        with closing(sqlite3.connect(database)) as db:
            assert db.execute("SELECT COUNT(*) FROM worker_handoffs").fetchone()[0] == 1
    print("PASS: real ledger import, exact revision, department isolation, duplicate retry, approval, progress and completion; fixture database removed.")

if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--engine-root", required=True)
    run(p.parse_args().engine_root)
