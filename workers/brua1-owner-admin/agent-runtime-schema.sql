-- Additive, idempotent migration for COMMAND_DB only. Existing queued commands remain intact.
CREATE TABLE IF NOT EXISTS os_agent_runs (
 command_id TEXT PRIMARY KEY REFERENCES os_commands(id),
 recipient TEXT NOT NULL CHECK(recipient IN ('boss','website_admin')),
 status TEXT NOT NULL CHECK(status IN ('claimed','in_progress','completed','blocked','failed','approval_required')),
 lease_hash TEXT NOT NULL CHECK(length(lease_hash)=64),
 lease_until INTEGER NOT NULL,
 attempts INTEGER NOT NULL CHECK(attempts BETWEEN 1 AND 3),
 result TEXT CHECK(result IS NULL OR length(result) BETWEEN 1 AND 4000),
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS os_agent_runs_recipient ON os_agent_runs(recipient,status,lease_until);
CREATE TRIGGER IF NOT EXISTS os_agent_run_insert AFTER INSERT ON os_agent_runs
BEGIN
 UPDATE os_commands SET status=NEW.status,updated_at=NEW.updated_at WHERE id=NEW.command_id;
 INSERT INTO os_command_events(command_id,status,recorded_at) VALUES(NEW.command_id,NEW.status,NEW.updated_at);
END;
CREATE TRIGGER IF NOT EXISTS os_agent_run_update AFTER UPDATE ON os_agent_runs
WHEN OLD.status<>NEW.status OR OLD.attempts<>NEW.attempts
BEGIN
 UPDATE os_commands SET status=NEW.status,updated_at=NEW.updated_at WHERE id=NEW.command_id;
 INSERT INTO os_command_events(command_id,status,recorded_at) VALUES(NEW.command_id,NEW.status,NEW.updated_at);
END;
