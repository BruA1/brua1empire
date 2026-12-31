-- Seed exact existing live allowlist plus owner before enabling dashboard writes.
CREATE TABLE IF NOT EXISTS soundlab_beta_admissions(
 member_id TEXT PRIMARY KEY REFERENCES network_members(id),
 source TEXT NOT NULL CHECK(source IN ('owner','existing','dashboard')),
 approved_at INTEGER NOT NULL CHECK(approved_at>0)
);
CREATE UNIQUE INDEX IF NOT EXISTS soundlab_beta_one_owner ON soundlab_beta_admissions(source) WHERE source='owner';
