CREATE TABLE IF NOT EXISTS os_expense_reports (
 report_month TEXT PRIMARY KEY CHECK(length(report_month)=7),
 observed_at INTEGER NOT NULL CHECK(observed_at>0),
 payload TEXT NOT NULL CHECK(length(payload)<=40000)
);
