-- Keep all receipts, including old quota exclusions. Store the tested model so
-- six-hour deduplication survives the 500-report retention limit. Missing legacy
-- models remain NULL; they must not be guessed from other reports.
ALTER TABLE ranking_receipts ADD COLUMN model TEXT;
--> statement-breakpoint
UPDATE ranking_receipts SET model=(SELECT NULLIF(TRIM(model),'') FROM runs WHERE runs.id=ranking_receipts.run_id);
--> statement-breakpoint
UPDATE ranking_receipts SET admitted=1
WHERE active=1 AND mode IN ('advanced','full') AND scoring_version='dual-core-aig-gsm8k-v1';
--> statement-breakpoint
UPDATE runs SET review_status='approved',
  data=json_set(data,'$.reviewStatus','approved','$.reviewNote','自动审核通过')
WHERE status='completed' AND review_status IN ('private','pending') AND id IN (
  SELECT run_id FROM ranking_receipts WHERE admitted=1 AND active=1
    AND mode IN ('advanced','full') AND scoring_version='dual-core-aig-gsm8k-v1'
);
--> statement-breakpoint
CREATE INDEX ranking_current_results ON ranking_receipts(scoring_version,active,admitted,mode,site_url,reviewed_at);
