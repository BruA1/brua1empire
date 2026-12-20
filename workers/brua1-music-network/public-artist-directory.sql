CREATE TABLE IF NOT EXISTS listening_profile_holds (member_id TEXT PRIMARY KEY REFERENCES listening_artists(member_id) ON DELETE CASCADE, noted_at INTEGER NOT NULL);
