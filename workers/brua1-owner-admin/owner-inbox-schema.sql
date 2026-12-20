CREATE TABLE IF NOT EXISTS os_owner_inbox (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, recipient TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN('dashboard_review','dashboard_fix','status_report','direct_command')),
 instructions TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS os_owner_inbox_created ON os_owner_inbox(created_at DESC,id DESC);
