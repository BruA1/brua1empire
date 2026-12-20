CREATE TABLE IF NOT EXISTS customer_pending_signups (
 challenge_id TEXT PRIMARY KEY REFERENCES network_email_challenges(id) ON DELETE CASCADE,
 browser_hash TEXT NOT NULL,
 display_name TEXT NOT NULL,
 password_hash TEXT NOT NULL,
 salt TEXT NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_pending_signups_expiry ON customer_pending_signups(expires_at);
