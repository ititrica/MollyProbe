-- Admission receipts outlive the 500-row public history. They contain no keys,
-- user remarks or raw responses, and make quotas and aggregates restart-safe.
CREATE TABLE ranking_receipts (
  run_id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL,
  reviewed_at TEXT NOT NULL,
  day TEXT NOT NULL,
  week TEXT NOT NULL,
  month TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('match','mismatch','suspected')),
  requests INTEGER NOT NULL,
  successful INTEGER NOT NULL,
  admitted INTEGER NOT NULL CHECK(admitted IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
--> statement-breakpoint
CREATE INDEX ranking_day ON ranking_receipts(site_url,day,admitted);
--> statement-breakpoint
CREATE INDEX ranking_week ON ranking_receipts(site_url,week,admitted);
--> statement-breakpoint
CREATE INDEX ranking_month ON ranking_receipts(site_url,month,admitted);
