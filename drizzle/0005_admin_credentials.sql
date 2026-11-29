-- ADMIN_PASSWORD remains the bootstrap credential until the administrator
-- changes it. Only salted, slow hashes are persisted; never plaintext.
CREATE TABLE admin_credentials (
  id INTEGER PRIMARY KEY CHECK(id=1),
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  version TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
ALTER TABLE sessions ADD COLUMN admin_version TEXT;
