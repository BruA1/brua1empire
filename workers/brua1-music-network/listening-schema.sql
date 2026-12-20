CREATE TABLE IF NOT EXISTS listening_artists (
 member_id TEXT PRIMARY KEY REFERENCES network_members(id), name TEXT NOT NULL,
 genre TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', visible INTEGER NOT NULL DEFAULT 0 CHECK(visible IN (0,1)),
 photo_key TEXT, photo_type TEXT, photo_size INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS listening_tracks (
 id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES listening_artists(member_id),
 title TEXT NOT NULL, genre TEXT NOT NULL, audio_type TEXT NOT NULL, audio_size INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN('pending','ready','hidden')), created INTEGER NOT NULL,
 cover_key TEXT, cover_type TEXT, cover_size INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS listening_tracks_member ON listening_tracks(member_id,created DESC);
CREATE INDEX IF NOT EXISTS listening_tracks_feed ON listening_tracks(state,created DESC);
CREATE TABLE IF NOT EXISTS listening_reports (
 track_id TEXT NOT NULL REFERENCES listening_tracks(id) ON DELETE CASCADE,
 reporter_id TEXT NOT NULL REFERENCES network_members(id), reason TEXT NOT NULL CHECK(reason IN('rights','inappropriate','spam')),
 created INTEGER NOT NULL, resolved_at INTEGER, PRIMARY KEY(track_id,reporter_id)
);
CREATE TABLE IF NOT EXISTS listening_upload_events (
 id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES network_members(id), created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS listening_upload_events_recent ON listening_upload_events(member_id,created);
CREATE TABLE IF NOT EXISTS listening_profile_holds (member_id TEXT PRIMARY KEY REFERENCES listening_artists(member_id) ON DELETE CASCADE, noted_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS listening_media_preferences (member_id TEXT PRIMARY KEY REFERENCES listening_artists(member_id) ON DELETE CASCADE, shared INTEGER NOT NULL DEFAULT 0 CHECK(shared IN(0,1)));
