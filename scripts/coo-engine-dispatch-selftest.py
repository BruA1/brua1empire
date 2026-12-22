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
    sspec = importlib.util.spec_from_file_location("receipt_sync", Path(__file__).with_name("coo-engine-receipt-sync.py"))
    sync = importlib.util.module_from_spec(sspec)
    sspec.loader.exec_module(sync)
    pspec = importlib.util.spec_from_file_location("supervised", Path(__file__).with_name("coo-engine-supervised-dispatch.py"))
    supervised = importlib.util.module_from_spec(pspec)
    pspec.loader.exec_module(supervised)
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
        file_id="FixtureDriveFileID0123456789"
        hash_value="a"*64
        topics={
            "daily_affirmations":"Fixture affirmation",
            "quality_control":f"Drive file ID: {file_id}; SHA-256: {hash_value}",
            "music_theory":f"Writer task ID: fixture-123; Drive file ID: {file_id}; SHA-256: {hash_value}",
            "publishing":"Metricool record ID: 12345; Brand: music",
            "digital_asset":f"Drive file ID: {file_id}; SHA-256: {hash_value}",
            "amazon_kdp":"ASIN: B000000001",
            "audience":"Date range: 2026-12-01 to 2026-12-21",
            "website_seo":"Public page: https://brua1.com/shop",
        }
        from workers.communication import handoff_idempotency_key
        for n,(recipient,target) in enumerate(topics.items(),1):
            a=dict(id=f"coo-00000000-0000-4000-8000-{n:012d}",recipient=recipient,topic=target,approved_at=now)
            a["revision"]=hashlib.sha256(json.dumps([a["id"],recipient,target,adapter.policy_for(recipient)],separators=(",",":")).encode()).hexdigest()
            receipt=adapter.import_one(ledger,a,now,allow_import=False)
            assert receipt is None
            expected=adapter.import_one(ledger,a,now)
            assert ledger.get_handoff(handoff_idempotency_key(adapter.SOURCE,0,a["id"]))["department_id"]==adapter.DEPARTMENTS[recipient]
            assert adapter.import_one(ledger,a,now,allow_import=False)==expected
        calls=[]
        def mock(path,payload):
            calls.append((path,payload))
            if path=="/poll":
                return {"assignments":[item]}
            return {"recorded":True,"id":payload["id"],"event_id":payload["event_id"]}
        assert sync.cycle(ledger,mock,now,apply=True)["synced"]==[done]
        assert calls[-1]==("/receipt",done)
        assert sync.cycle(ledger,mock,now)["preview"]==[done]
        missing={**item,"id":"coo-00000000-0000-4000-8000-000000000099"}
        missing["revision"]=hashlib.sha256(json.dumps([missing["id"],missing["recipient"],missing["topic"],adapter.POLICY],separators=(",",":")).encode()).hexdigest()
        isolated_sync=sync.cycle(ledger,lambda path,payload:{"assignments":[missing]},now,apply=True)
        assert isolated_sync["not_imported"]==[missing["id"]]
        with closing(sqlite3.connect(database)) as db:
            assert db.execute("SELECT COUNT(*) FROM worker_handoffs").fetchone()[0]==9
        fresh={**missing,"approved_at":now+1}
        assert supervised.choose({"assignments":[missing]},now+1,now,"music_production") is None
        assert supervised.choose({"assignments":[fresh]},now+1,now,"daily_affirmations") is None
        assert supervised.choose({"assignments":[fresh]},now+1,now,"music_production")==fresh
        def provider(path,payload):
            if path=="/poll":
                return {"assignments":[fresh]}
            return {"recorded":True,"id":payload["id"],"event_id":payload["event_id"]}
        must_fail(lambda:supervised.import_fresh(ledger,provider,now+1,now,"music_production",lambda:False))
        assert supervised.import_fresh(ledger,provider,now+1,now,"music_production",lambda:True)==fresh["id"]
        with closing(sqlite3.connect(database)) as db:
            assert db.execute("SELECT COUNT(*) FROM worker_handoffs").fetchone()[0]==10
    print("PASS: nine department routes, exact revision, department isolation, duplicate retry, approval, progress, completion and receipt-only sync; fixture database removed.")

if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--engine-root", required=True)
    run(p.parse_args().engine_root)
