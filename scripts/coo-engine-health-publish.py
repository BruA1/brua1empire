"""Publish only a sanitized worker-health observation, using the existing engine CLI."""
import argparse
import datetime as dt
import getpass
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.request

ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}\Z")
TOKEN = re.compile(r"[A-Za-z0-9_-]{43,128}\Z")
STATUSES = {"healthy", "stale", "unknown", "unhealthy", "offline", "error", "busy", "degraded"}
URL = re.compile(r"https://[a-z0-9.-]+/status\Z")

def normalize(rows, observed):
    if not isinstance(rows, list) or len(rows) > 64:
        raise ValueError("Invalid engine health list")
    workers = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Invalid worker")
        worker, department = row.get("worker_id"), row.get("department")
        if not isinstance(worker, str) or not ID.fullmatch(worker) or worker in seen or not isinstance(department, str) or not ID.fullmatch(department):
            raise ValueError("Invalid worker identity")
        seen.add(worker)
        heartbeat = row.get("last_heartbeat")
        stamp = None
        if heartbeat is not None:
            parsed = dt.datetime.fromisoformat(heartbeat.replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                raise ValueError("Heartbeat lacks timezone")
            stamp = int(parsed.timestamp())
            if stamp <= 0 or stamp > observed + 60:
                raise ValueError("Invalid heartbeat timestamp")
        task = row.get("last_task_id")
        if not isinstance(task, str) or not ID.fullmatch(task):
            task = None
        workers.append({"worker_id":worker,"department":department,
                        "status":row.get("status") if row.get("status") in STATUSES else "unknown",
                        "health":row.get("health") if row.get("health") in STATUSES else "unknown",
                        "last_heartbeat":stamp,"last_task_id":task,
                        "has_error":bool(row.get("last_error"))})
    return {"observed_at":observed,"workers":workers}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--engine-root", required=True, type=Path)
    p.add_argument("--url", required=True, help="Exact approved HTTPS status endpoint")
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args()
    if not URL.fullmatch(a.url):
        p.error("Use the approved exact HTTPS /status endpoint")
    root = a.engine_root.resolve()
    python = root / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    env = dict(os.environ)
    token = env.pop("BRUA1_COO_STATUS_TOKEN", None)
    result = subprocess.run([str(python), "main.py", "--worker-health"], cwd=root, env=env, capture_output=True, text=True, timeout=30, check=True)
    data = normalize(json.loads(result.stdout), int(time.time()))
    if a.dry_run:
        print(json.dumps(data, indent=2))
        return
    if not token and not sys.stdin.isatty():
        p.error("Protected status credential missing; noninteractive run stopped")
    token = token or getpass.getpass("Status-only credential: ")
    if not TOKEN.fullmatch(token):
        p.error("Invalid status credential")
    body = json.dumps(data, separators=(",", ":")).encode()
    req = urllib.request.Request(a.url, body, headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"}, method="POST")
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(req, timeout=15) as response:
            confirmed = json.loads(response.read(2048))
            if confirmed != {"state":"recorded","observed_at":data["observed_at"]}:
                raise ValueError("Unexpected receipt")
    except Exception:
        raise SystemExit("Status upload failed; no success claimed") from None
    print("Status observation recorded:", data["observed_at"])

if __name__ == "__main__":
    main()
