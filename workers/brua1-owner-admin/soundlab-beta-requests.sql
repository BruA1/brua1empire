-- Records an explicit request by an authenticated verified community member.
CREATE TABLE IF NOT EXISTS soundlab_beta_requests (
 member_id TEXT PRIMARY KEY REFERENCES network_members(id),
 requested_at INTEGER NOT NULL CHECK(requested_at>0)
);
