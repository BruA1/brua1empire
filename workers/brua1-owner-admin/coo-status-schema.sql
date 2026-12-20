-- Additive, dedicated status snapshot. Apply only to the verified COMMAND_DB.
CREATE TABLE IF NOT EXISTS os_coo_engine_health (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 observed_at INTEGER NOT NULL CHECK(observed_at>0),
 received_at INTEGER NOT NULL CHECK(received_at>0),
 payload TEXT NOT NULL CHECK(length(payload) BETWEEN 2 AND 20000)
);
