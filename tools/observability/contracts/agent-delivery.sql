-- Private database. A single insert deduplicates and increments the aggregate atomically.
CREATE TABLE IF NOT EXISTS agent_receipts (
 id TEXT PRIMARY KEY, bucket INTEGER NOT NULL, release TEXT NOT NULL,
 operation TEXT NOT NULL, method TEXT NOT NULL, format TEXT NOT NULL,
 outcome TEXT NOT NULL, elapsed TEXT NOT NULL, bytes TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_expiry ON agent_receipts(bucket);
CREATE TABLE IF NOT EXISTS agent_totals (
 bucket INTEGER NOT NULL, release TEXT NOT NULL, operation TEXT NOT NULL,
 method TEXT NOT NULL, format TEXT NOT NULL, outcome TEXT NOT NULL, n INTEGER NOT NULL,
 PRIMARY KEY(bucket,release,operation,method,format,outcome)
);
CREATE TRIGGER IF NOT EXISTS agent_count AFTER INSERT ON agent_receipts BEGIN
 INSERT INTO agent_totals VALUES(NEW.bucket,NEW.release,NEW.operation,NEW.method,NEW.format,NEW.outcome,1)
 ON CONFLICT DO UPDATE SET n=n+1;
END;
CREATE TABLE IF NOT EXISTS agent_intervals(bucket INTEGER PRIMARY KEY, release TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS agent_reports (
 source TEXT NOT NULL, release TEXT NOT NULL, period TEXT NOT NULL, through INTEGER NOT NULL,
 payload TEXT NOT NULL, PRIMARY KEY(source,release,period)
);
