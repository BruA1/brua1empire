-- Apply only to a dedicated owner-command database. Never NETWORK_DB.
CREATE TABLE IF NOT EXISTS os_commands (
 id TEXT PRIMARY KEY,
 request_id TEXT NOT NULL UNIQUE,
 recipient TEXT NOT NULL CHECK(recipient IN ('boss','website_admin')),
 action TEXT NOT NULL CHECK(action IN ('dashboard_review','dashboard_fix','status_report')),
 instructions TEXT NOT NULL CHECK(length(instructions) BETWEEN 1 AND 2000),
 status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','claimed','in_progress','completed','blocked','failed','approval_required')),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS os_commands_created ON os_commands(created_at DESC,id);
CREATE TABLE IF NOT EXISTS os_command_events (
 event_id INTEGER PRIMARY KEY,
 command_id TEXT NOT NULL REFERENCES os_commands(id),
 status TEXT NOT NULL,
 recorded_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS os_command_created AFTER INSERT ON os_commands
BEGIN
 INSERT INTO os_command_events(command_id,status,recorded_at) VALUES(NEW.id,NEW.status,NEW.created_at);
END;
