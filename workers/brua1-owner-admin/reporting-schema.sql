-- Dedicated COMMAND_DB only. No account identifiers, transactions or credentials.
CREATE TABLE IF NOT EXISTS os_reporting_snapshots (
 source TEXT PRIMARY KEY CHECK(source IN ('central_brain','paypal','metricool')),
 observed_at INTEGER NOT NULL CHECK(observed_at>0),
 payload TEXT NOT NULL CHECK(length(payload) BETWEEN 2 AND 200000)
);
