-- Retain every reservation, even after a timeout. A provider can charge
-- for a request even if it never returned a usable response.
CREATE TABLE attempts (
  id INTEGER PRIMARY KEY,
  job TEXT NOT NULL,
  started INTEGER NOT NULL DEFAULT (unixepoch()),
  chars INTEGER NOT NULL
);
CREATE INDEX by_job ON attempts(job, started);
CREATE INDEX by_day ON attempts(started);
CREATE TABLE chains (id TEXT PRIMARY KEY, started INTEGER NOT NULL);
