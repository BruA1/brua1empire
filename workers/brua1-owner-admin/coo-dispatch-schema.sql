-- Additive pilot only. Apply to COMMAND_DB, after verifying the existing approval schema.
CREATE TABLE IF NOT EXISTS os_coo_dispatch (
 id TEXT PRIMARY KEY,
 revision TEXT NOT NULL CHECK(length(revision)=64),
 recipient TEXT NOT NULL CHECK(recipient IN ('music_production','daily_affirmations')),
 topic TEXT NOT NULL CHECK(length(topic) BETWEEN 1 AND 300),
 created_at INTEGER NOT NULL CHECK(created_at>0),
 FOREIGN KEY(id,revision) REFERENCES os_approval_requests(id,revision)
);
CREATE UNIQUE INDEX IF NOT EXISTS os_coo_dispatch_topic_once ON os_coo_dispatch(recipient,lower(topic));
CREATE TRIGGER IF NOT EXISTS os_coo_dispatch_immutable_update BEFORE UPDATE ON os_coo_dispatch
BEGIN SELECT RAISE(ABORT,'Immutable dispatch'); END;
CREATE TRIGGER IF NOT EXISTS os_coo_dispatch_immutable_delete BEFORE DELETE ON os_coo_dispatch
BEGIN SELECT RAISE(ABORT,'Retain dispatch audit'); END;
CREATE TABLE IF NOT EXISTS os_coo_dispatch_receipts (
 id TEXT PRIMARY KEY,
 revision TEXT NOT NULL CHECK(length(revision)=64),
 event_id INTEGER NOT NULL CHECK(event_id>0),
 state TEXT NOT NULL CHECK(state IN ('offered','claimed','acknowledged','in_progress','completed','blocked','failed')),
 evidence_count INTEGER NOT NULL CHECK(evidence_count BETWEEN 0 AND 64),
 received_at INTEGER NOT NULL CHECK(received_at>0),
 CHECK((state='completed' AND evidence_count>0) OR (state!='completed' AND evidence_count=0)),
 FOREIGN KEY(id) REFERENCES os_coo_dispatch(id)
);

-- Matches the existing cloud broker revocation ledger; preserves immutable dispatch history.
CREATE TABLE IF NOT EXISTS cloud_coo_revocations (
 id TEXT PRIMARY KEY REFERENCES os_coo_dispatch(id),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 200),
 revoked_at INTEGER NOT NULL
);
