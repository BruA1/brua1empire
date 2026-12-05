-- Additive migration for the community database only. Never merge or delete legacy accounts.
CREATE TABLE IF NOT EXISTS network_password_accounts(
 member_id TEXT PRIMARY KEY REFERENCES network_members(id),
 email TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(email COLLATE BINARY = lower(trim(email))),
 password_hash TEXT NOT NULL CHECK(length(password_hash)=64),
 salt TEXT NOT NULL CHECK(length(salt)=32),
 verified_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS network_email_challenges(
 id TEXT PRIMARY KEY, email TEXT NOT NULL, purpose TEXT NOT NULL CHECK(purpose IN ('signup','upgrade','reset')),
 member_id TEXT, code_hash TEXT NOT NULL UNIQUE CHECK(length(code_hash)=64),
 ip_hash TEXT NOT NULL CHECK(length(ip_hash)=64), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
);
CREATE INDEX IF NOT EXISTS network_email_challenge_email ON network_email_challenges(email,created_at);
CREATE INDEX IF NOT EXISTS network_email_challenge_ip ON network_email_challenges(ip_hash,created_at);
CREATE TABLE IF NOT EXISTS network_password_attempts(
 id TEXT PRIMARY KEY,email TEXT NOT NULL,ip_hash TEXT NOT NULL,created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS network_password_attempts_email ON network_password_attempts(email,created_at);
CREATE INDEX IF NOT EXISTS network_password_attempts_ip ON network_password_attempts(ip_hash,created_at);

-- Customer terms do not confer community membership or payment entitlements.
CREATE TABLE IF NOT EXISTS customer_account_consents(member_id TEXT PRIMARY KEY REFERENCES network_members(id),terms_version TEXT NOT NULL,accepted_at INTEGER NOT NULL);
