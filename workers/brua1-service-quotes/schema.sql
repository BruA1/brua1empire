CREATE TABLE IF NOT EXISTS service_quotes (
 reference TEXT PRIMARY KEY,
 payload_hash TEXT NOT NULL,
 email_hash TEXT NOT NULL,
 payload TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 consent_version TEXT NOT NULL,
 notification_status TEXT NOT NULL CHECK(notification_status IN ('pending','sent','review'))
);
CREATE INDEX IF NOT EXISTS service_quotes_email_time ON service_quotes(email_hash,created_at);
CREATE INDEX IF NOT EXISTS service_quotes_time ON service_quotes(created_at);
