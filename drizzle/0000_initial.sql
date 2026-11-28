CREATE TABLE sessions (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'guest', expires_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE rate_limits (id TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE settings (id TEXT PRIMARY KEY, value TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE probes (id TEXT PRIMARY KEY, value TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE runs (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, provider_name TEXT NOT NULL, model TEXT NOT NULL, protocol TEXT NOT NULL, suite TEXT NOT NULL, suite_version TEXT NOT NULL, status TEXT NOT NULL, review_status TEXT NOT NULL DEFAULT 'private', data TEXT NOT NULL, lock_token TEXT, lock_at INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX runs_owner ON runs(owner_id, created_at);
--> statement-breakpoint
CREATE INDEX runs_review ON runs(review_status, status);
--> statement-breakpoint
CREATE TABLE baselines (id TEXT PRIMARY KEY, data TEXT NOT NULL, results TEXT NOT NULL, created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE audit_log (id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, subject TEXT NOT NULL, created_at TEXT NOT NULL);
