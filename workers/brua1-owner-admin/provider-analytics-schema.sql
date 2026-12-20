-- Owner COMMAND_DB only. Store provider aggregates, never user or order rows or credentials.
CREATE TABLE IF NOT EXISTS os_analytics_reports (
 source TEXT PRIMARY KEY CHECK(source IN ('google_analytics','amazon_associates','amazon_storefront','amazon_kdp')),
 observed_at INTEGER NOT NULL CHECK(observed_at>0), period_start TEXT NOT NULL, period_end TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(length(payload) BETWEEN 2 AND 18000)
);
