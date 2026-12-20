CREATE TABLE IF NOT EXISTS os_owner_inbox_receipts (
 command_id TEXT PRIMARY KEY,
 recipient TEXT NOT NULL CHECK(recipient='bruno'),
 state TEXT NOT NULL CHECK(state IN ('acknowledged','completed','blocked')),
 received_at INTEGER NOT NULL CHECK(received_at>0),
 updated_at INTEGER NOT NULL CHECK(updated_at>=received_at),
 result TEXT CHECK(result IS NULL OR length(result) BETWEEN 1 AND 1600),
 CHECK(state!='completed' OR result IS NOT NULL)
);
