-- Explicit migration of initial pilot tables; requires verified backup and release authorization.
PRAGMA defer_foreign_keys = ON;
-- Additive pilot only. Apply to COMMAND_DB, after verifying the existing approval schema.
CREATE TABLE os_coo_dispatch_qa_stage (
 id TEXT PRIMARY KEY,
 revision TEXT NOT NULL CHECK(length(revision)=64),
 recipient TEXT NOT NULL CHECK(recipient IN ('music_production','daily_affirmations','quality_control','music_theory','publishing','digital_asset','amazon_kdp','audience','website_seo')),
 topic TEXT NOT NULL CHECK(length(topic) BETWEEN 1 AND 300),
 created_at INTEGER NOT NULL CHECK(created_at>0),
 FOREIGN KEY(id,revision) REFERENCES os_approval_requests(id,revision)
);
CREATE TABLE os_coo_dispatch_receipts_qa_stage (
 id TEXT PRIMARY KEY,
 revision TEXT NOT NULL CHECK(length(revision)=64),
 event_id INTEGER NOT NULL CHECK(event_id>0),
 state TEXT NOT NULL CHECK(state IN ('offered','claimed','acknowledged','in_progress','completed','blocked','failed')),
 evidence_count INTEGER NOT NULL CHECK(evidence_count BETWEEN 0 AND 64),
 received_at INTEGER NOT NULL CHECK(received_at>0),
 CHECK((state='completed' AND evidence_count>0) OR (state!='completed' AND evidence_count=0)),
 FOREIGN KEY(id) REFERENCES os_coo_dispatch_qa_stage(id)
);

INSERT INTO os_coo_dispatch_qa_stage(id,revision,recipient,topic,created_at)
 SELECT id,revision,recipient,topic,created_at FROM os_coo_dispatch;
INSERT INTO os_coo_dispatch_receipts_qa_stage(id,revision,event_id,state,evidence_count,received_at)
 SELECT id,revision,event_id,state,evidence_count,received_at FROM os_coo_dispatch_receipts;
DROP TABLE os_coo_dispatch_receipts;
DROP TABLE os_coo_dispatch;
ALTER TABLE os_coo_dispatch_qa_stage RENAME TO os_coo_dispatch;
ALTER TABLE os_coo_dispatch_receipts_qa_stage RENAME TO os_coo_dispatch_receipts;
CREATE UNIQUE INDEX IF NOT EXISTS os_coo_dispatch_topic_once ON os_coo_dispatch(recipient,lower(topic));
CREATE TRIGGER IF NOT EXISTS os_coo_dispatch_immutable_update BEFORE UPDATE ON os_coo_dispatch
BEGIN SELECT RAISE(ABORT,'Immutable dispatch'); END;
CREATE TRIGGER IF NOT EXISTS os_coo_dispatch_immutable_delete BEFORE DELETE ON os_coo_dispatch
BEGIN SELECT RAISE(ABORT,'Retain dispatch audit'); END;
