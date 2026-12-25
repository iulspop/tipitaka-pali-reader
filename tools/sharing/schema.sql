-- Audio requires editorial import. Reading cards use published release packs only.
CREATE TABLE IF NOT EXISTS templates(
  digest TEXT PRIMARY KEY, work TEXT NOT NULL, manifest TEXT NOT NULL,
  receipt TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1
);
-- Supplemental playback information. Keep the published text, audio and IDs immutable.
CREATE TABLE IF NOT EXISTS word_tracks(
  template TEXT PRIMARY KEY REFERENCES templates(digest),
  audio TEXT NOT NULL, words TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS templates_work ON templates(work,enabled);
CREATE TABLE IF NOT EXISTS publications(
  id TEXT PRIMARY KEY, definition TEXT UNIQUE NOT NULL,
  template TEXT NOT NULL REFERENCES templates(digest),
  kind TEXT NOT NULL CHECK(kind IN ('quote','clip')),
  parent TEXT REFERENCES publications(id),
  state TEXT NOT NULL CHECK(state IN ('pending','ready','withdrawn','failed')),
  created INTEGER NOT NULL, CHECK((kind='quote')=(parent IS NULL))
);
-- Durable outbox. A scheduled scan recovers missed dispatches and expired leases.
CREATE INDEX IF NOT EXISTS publications_by_template ON publications(template,state,kind);
CREATE INDEX IF NOT EXISTS publications_by_parent ON publications(parent);
CREATE TABLE IF NOT EXISTS jobs(
  id TEXT PRIMARY KEY REFERENCES publications(id), attempts INTEGER DEFAULT 0,
  lease INTEGER DEFAULT 0, error TEXT, finished INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(finished,lease);
CREATE TABLE IF NOT EXISTS requests(
  capability TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
  publication TEXT NOT NULL REFERENCES publications(id)
);
CREATE TABLE IF NOT EXISTS decisions(
  id TEXT NOT NULL REFERENCES publications(id), reviewer TEXT NOT NULL,
  receipt TEXT NOT NULL, reason TEXT NOT NULL, replacement TEXT,
  decided INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS revoke AFTER INSERT ON decisions BEGIN
  UPDATE publications SET state='withdrawn' WHERE id=NEW.id OR parent=NEW.id;
  UPDATE jobs SET finished=1 WHERE id IN (SELECT id FROM publications WHERE state='withdrawn');
END;
CREATE TRIGGER IF NOT EXISTS retired BEFORE UPDATE OF state ON publications
WHEN OLD.state='withdrawn' AND NEW.state!='withdrawn' BEGIN
  SELECT RAISE(ABORT,'permanent withdrawal');
END;
CREATE TRIGGER IF NOT EXISTS block_pack AFTER UPDATE OF enabled ON templates
WHEN NEW.enabled=0 BEGIN
  UPDATE publications SET state='withdrawn' WHERE template=NEW.digest OR parent IN
    (SELECT id FROM publications WHERE template=NEW.digest);
  UPDATE jobs SET finished=1 WHERE id IN (SELECT id FROM publications WHERE state='withdrawn');
END;
