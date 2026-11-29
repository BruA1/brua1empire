-- Additive production order database migration; no customer records modified.
CREATE TABLE IF NOT EXISTS network_verified_inbox(event_id TEXT PRIMARY KEY,event_type TEXT NOT NULL,resource_id TEXT NOT NULL,subscription_hint TEXT,status TEXT NOT NULL DEFAULT 'NETWORK_RECONCILE_REQUIRED',attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at INTEGER NOT NULL,outcome TEXT);
CREATE INDEX IF NOT EXISTS network_verified_inbox_due ON network_verified_inbox(status,next_attempt_at);
