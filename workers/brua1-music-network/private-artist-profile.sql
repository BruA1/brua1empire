CREATE TABLE IF NOT EXISTS listening_artists (
 member_id TEXT PRIMARY KEY REFERENCES network_members(id), name TEXT NOT NULL,
 genre TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', visible INTEGER NOT NULL DEFAULT 0 CHECK(visible IN (0,1)),
 photo_key TEXT, photo_type TEXT, photo_size INTEGER NOT NULL DEFAULT 0
);
