-- Preserve old receipts and quotas. Old request success metrics cannot be
-- reinterpreted as fingerprint or intelligence passes without evidence.
ALTER TABLE ranking_receipts ADD COLUMN mode TEXT;
--> statement-breakpoint
ALTER TABLE ranking_receipts ADD COLUMN scoring_version TEXT;
--> statement-breakpoint
ALTER TABLE ranking_receipts ADD COLUMN fingerprint_outcome TEXT;
--> statement-breakpoint
ALTER TABLE ranking_receipts ADD COLUMN intelligence_outcome TEXT;
--> statement-breakpoint
UPDATE ranking_receipts SET mode=(SELECT json_extract(data,'$.mode') FROM runs WHERE runs.id=ranking_receipts.run_id);
--> statement-breakpoint
UPDATE ranking_receipts SET mode='quick' WHERE mode IS NULL AND EXISTS (
  SELECT 1 FROM runs WHERE runs.id=ranking_receipts.run_id AND json_extract(data,'$.packageId')='ikaleio/lm-detector'
);
