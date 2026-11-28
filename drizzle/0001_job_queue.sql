ALTER TABLE runs ADD COLUMN queue_mode TEXT;
--> statement-breakpoint
CREATE INDEX runs_history ON runs(created_at DESC);
--> statement-breakpoint
CREATE INDEX runs_queue ON runs(status, created_at) WHERE queue_mode IS NOT NULL;
--> statement-breakpoint
DELETE FROM runs WHERE rowid IN (SELECT rowid FROM runs ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET 500);
--> statement-breakpoint
CREATE TRIGGER runs_capacity BEFORE INSERT ON runs
WHEN (SELECT COUNT(*) FROM runs) >= 500 AND NOT EXISTS (
  SELECT 1 FROM runs WHERE lock_token IS NULL AND (queue_mode IS NULL OR status IN ('completed','cancelled'))
)
BEGIN
  SELECT RAISE(ABORT, 'MollyProbe queue full');
END;
--> statement-breakpoint
CREATE TRIGGER runs_retention AFTER INSERT ON runs
WHEN (SELECT COUNT(*) FROM runs) > 500
BEGIN
  DELETE FROM runs WHERE rowid = (
    SELECT rowid FROM runs WHERE rowid != NEW.rowid AND lock_token IS NULL
      AND (queue_mode IS NULL OR status IN ('completed','cancelled'))
    ORDER BY created_at, rowid LIMIT 1
  );
END;
