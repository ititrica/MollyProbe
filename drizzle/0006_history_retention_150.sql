-- Ranking receipts are independent of report retention. Never evict locked,
-- running or queued work; any excess active work drains down to the new limit.
DROP TRIGGER runs_capacity;
--> statement-breakpoint
DROP TRIGGER runs_retention;
--> statement-breakpoint
DELETE FROM runs WHERE rowid IN (
  SELECT rowid FROM runs WHERE lock_token IS NULL
    AND (queue_mode IS NULL OR status IN ('completed','cancelled'))
  ORDER BY created_at, rowid
  LIMIT MAX(0, (SELECT COUNT(*) FROM runs) - 150)
);
--> statement-breakpoint
CREATE TRIGGER runs_capacity BEFORE INSERT ON runs
WHEN (SELECT COUNT(*) FROM runs WHERE lock_token IS NOT NULL
  OR (queue_mode IS NOT NULL AND status NOT IN ('completed','cancelled'))) >= 150
BEGIN
  SELECT RAISE(ABORT, 'MollyProbe queue full');
END;
--> statement-breakpoint
CREATE TRIGGER runs_retention AFTER INSERT ON runs
WHEN (SELECT COUNT(*) FROM runs) > 150
BEGIN
  DELETE FROM runs WHERE rowid IN (
    SELECT rowid FROM runs WHERE rowid != NEW.rowid AND lock_token IS NULL
      AND (queue_mode IS NULL OR status IN ('completed','cancelled'))
    ORDER BY created_at, rowid
    LIMIT MAX(0, (SELECT COUNT(*) FROM runs) - 150)
  );
END;
--> statement-breakpoint
CREATE TRIGGER runs_retention_settled AFTER UPDATE OF status, lock_token, queue_mode ON runs
WHEN (SELECT COUNT(*) FROM runs) > 150
BEGIN
  DELETE FROM runs WHERE rowid IN (
    SELECT rowid FROM runs WHERE lock_token IS NULL
      AND (queue_mode IS NULL OR status IN ('completed','cancelled'))
    ORDER BY created_at, rowid
    LIMIT MAX(0, (SELECT COUNT(*) FROM runs) - 150)
  );
END;
