-- Only public preferred source references. No text, audio or listener IDs.
CREATE TABLE IF NOT EXISTS reusable_groups(
  fingerprint TEXT PRIMARY KEY,
  edition TEXT NOT NULL,
  position INTEGER NOT NULL,
  asset TEXT NOT NULL
);
