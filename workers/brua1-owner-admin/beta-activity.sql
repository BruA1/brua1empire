CREATE TABLE IF NOT EXISTS soundlab_beta_activity (
 member_id TEXT PRIMARY KEY REFERENCES network_members(id) ON DELETE CASCADE,
 last_opened_at INTEGER NOT NULL DEFAULT 0,
 last_seen_at INTEGER NOT NULL,
 last_interaction_at INTEGER NOT NULL DEFAULT 0,
 session_started_at INTEGER NOT NULL,
 session_active_seconds INTEGER NOT NULL DEFAULT 0 CHECK(session_active_seconds>=0),
 last_bucket INTEGER NOT NULL DEFAULT -1,
 last_project_saved_at INTEGER NOT NULL DEFAULT 0
);
