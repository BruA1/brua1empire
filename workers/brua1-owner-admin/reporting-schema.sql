-- Dedicated COMMAND_DB only. No account identifiers, transactions or credentials.
CREATE TABLE IF NOT EXISTS os_reporting_snapshots (
 source TEXT PRIMARY KEY CHECK(source IN ('central_brain','paypal','metricool')),
 observed_at INTEGER NOT NULL CHECK(observed_at>0),
 payload TEXT NOT NULL CHECK(length(payload) BETWEEN 2 AND 200000)
);

-- Bounded model reservations; only the separately enabled private runner uses this.
CREATE TABLE IF NOT EXISTS os_ai_daily_usage(day TEXT PRIMARY KEY,calls INTEGER NOT NULL CHECK(calls BETWEEN 1 AND 20));

-- Sanitized, bounded operational projection only; trusted connector refreshes it separately.
CREATE TABLE IF NOT EXISTS os_brain_snapshot(singleton INTEGER PRIMARY KEY CHECK(singleton=1),observed_at INTEGER NOT NULL CHECK(observed_at>0),payload TEXT NOT NULL CHECK(length(payload) BETWEEN 2 AND 900000));
