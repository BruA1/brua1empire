CREATE TABLE IF NOT EXISTS os_approval_requests (
 id TEXT NOT NULL, revision TEXT NOT NULL, title TEXT NOT NULL, scope TEXT NOT NULL,
 created_at INTEGER NOT NULL, PRIMARY KEY(id,revision)
);
CREATE TABLE IF NOT EXISTS os_approval_decisions (
 id TEXT NOT NULL, revision TEXT NOT NULL,
 decision TEXT NOT NULL CHECK(decision IN ('approved','rejected','changes_requested')),
 decided_at INTEGER NOT NULL, PRIMARY KEY(id,revision),
 FOREIGN KEY(id,revision) REFERENCES os_approval_requests(id,revision)
);
CREATE TRIGGER IF NOT EXISTS os_approval_decisions_no_update BEFORE UPDATE ON os_approval_decisions BEGIN SELECT RAISE(ABORT,'Immutable decision'); END;
CREATE TRIGGER IF NOT EXISTS os_approval_decisions_no_delete BEFORE DELETE ON os_approval_decisions BEGIN SELECT RAISE(ABORT,'Immutable decision'); END;
CREATE TRIGGER IF NOT EXISTS os_approval_requests_no_update BEFORE UPDATE ON os_approval_requests BEGIN SELECT RAISE(ABORT,'Immutable request'); END;
CREATE TRIGGER IF NOT EXISTS os_approval_requests_no_delete BEFORE DELETE ON os_approval_requests BEGIN SELECT RAISE(ABORT,'Immutable request'); END;

-- Initial requests describe authorization only, not verified connectivity.
INSERT INTO os_approval_requests(id,revision,title,scope,created_at) VALUES
('central-brain','v1','Central Brain integration','Scoped read-only synchronization and reporting',unixepoch()),
('paypal','v1','PayPal integration','Read-only financial reporting; no payment execution',unixepoch()),
('metricool','v1','Metricool integration','Read-only schedule and analytics reporting',unixepoch()),
('agent-execution','v1','Agent execution','Private command gateway and authorized runner activation',unixepoch())
ON CONFLICT(id,revision) DO NOTHING;
