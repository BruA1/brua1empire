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
