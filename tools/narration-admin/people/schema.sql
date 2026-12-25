CREATE TABLE IF NOT EXISTS members (
  email TEXT PRIMARY KEY,
  id TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('viewer','support')),
  subject TEXT UNIQUE,
  sent INTEGER NOT NULL,
  accepted INTEGER,
  CHECK((subject IS NULL) = (accepted IS NULL))
);
CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS enrollment (
  account TEXT PRIMARY KEY,
  digest TEXT UNIQUE NOT NULL,
  host TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS keys (
  account TEXT PRIMARY KEY,
  host TEXT NOT NULL,
  credential TEXT UNIQUE NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS challenges (
  nonce TEXT PRIMARY KEY,
  host TEXT NOT NULL,
  account TEXT,
  challenge TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  digest TEXT PRIMARY KEY,
  host TEXT NOT NULL,
  account TEXT NOT NULL REFERENCES keys(account) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS forget_member AFTER DELETE ON members BEGIN
  DELETE FROM enrollment WHERE account=OLD.id;
  DELETE FROM keys WHERE account=OLD.id;
  DELETE FROM challenges WHERE account=OLD.id;
END;
