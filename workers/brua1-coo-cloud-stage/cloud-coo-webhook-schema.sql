CREATE TABLE IF NOT EXISTS cloud_coo_webhook_outbox (
 task_id TEXT PRIMARY KEY REFERENCES cloud_coo_tasks(id),
 revision TEXT NOT NULL CHECK(length(revision)=64),
 attempted_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN('attempting','accepted','rejected','ambiguous')),
 status_code INTEGER,
 updated_at INTEGER NOT NULL
);