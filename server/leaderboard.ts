import type { LeaderboardEntry, Run } from '../shared/types';
import { assessmentVersion, combineCoreResults } from '../shared/assessment';
import { publicAddress } from './site-address';
import { digest } from './probes';

/** Retained as receipt metadata, not admission limits. */
export function rankingPeriods(now: Date) {
  const local = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const day = local.toISOString().slice(0, 10);
  local.setUTCDate(local.getUTCDate() - (local.getUTCDay() + 6) % 7);
  return { day, week: local.toISOString().slice(0, 10), month: day.slice(0, 7) };
}

export function rankingOutcome(run: Run) {
  if (run.status !== 'completed' || (run.queueState && run.queueState !== 'completed')) return 'insufficient';
  if(!['advanced','full'].includes(run.mode??'')||run.assessment?.version!==assessmentVersion)return 'insufficient';
  return combineCoreResults(run.assessment.identity,run.assessment.intelligence);
}

export function requestCounts(runs: Pick<Run, 'results' | 'sampling' | 'testResults'>[]) {
  let attempts = 0, successful = 0;
  for (const run of runs) {
    if (run.testResults) {
      for (const result of run.testResults) { attempts += result.attempts; successful += result.successful; }
      continue;
    }
    for (const [index, result] of run.results.entries()) {
      if(result.skipped)continue;
      attempts += Math.max(1, run.sampling?.[index]?.attempt ?? 1);
      if (result.status !== 'error' && result.status !== 'unknown') successful++;
    }
  }
  return { attempts, successful };
}

/** Save every eligible result once, in the terminal-run transaction. Six-hour
 * deduplication happens when aggregating, so withdrawals can be recomputed. */
export function automaticReviewStatements(db: D1Database, run: Run, now = new Date()) {
  const outcome = rankingOutcome(run);
  if (outcome === 'insufficient' || !['private', 'pending'].includes(run.reviewStatus)) return [];
  const site = publicAddress(run.baseUrl);
  if (!/^https?:\/\//.test(site)) return [];
  const { day, week, month } = rankingPeriods(now);
  const { attempts, successful } = requestCounts([run]);
  return [
    db.prepare(`INSERT OR IGNORE INTO ranking_receipts
      (run_id,site_url,reviewed_at,day,week,month,outcome,requests,successful,mode,scoring_version,fingerprint_outcome,intelligence_outcome,model,admitted)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,1
      WHERE EXISTS(SELECT 1 FROM runs WHERE id=? AND status='completed' AND review_status IN ('private','pending'))`)
      .bind(run.id, site, now.toISOString(), day, week, month, outcome, attempts, successful,
        run.mode!, assessmentVersion, run.assessment!.identity, run.assessment!.intelligence, run.model.trim(), run.id),
    db.prepare(`UPDATE runs SET
      review_status='approved',data=json_set(data,'$.reviewStatus','approved','$.reviewNote','自动审核通过')
      WHERE id=? AND review_status IN ('private','pending') AND EXISTS(
        SELECT 1 FROM ranking_receipts WHERE run_id=? AND admitted=1 AND active=1)`)
      .bind(run.id, run.id),
  ];
}

export async function refreshReview(db: D1Database, run: Run) {
  const row = await db.prepare("SELECT review_status AS status,json_extract(data,'$.reviewNote') AS note FROM runs WHERE id=?")
    .bind(run.id).first<{ status: Run['reviewStatus']; note: string }>();
  if (row) { run.reviewStatus = row.status; run.reviewNote = row.note; }
}

export async function leaderboard(db: D1Database): Promise<LeaderboardEntry[]> {
  // Anchor each six-hour interval to its first effective result, not a calendar
  // bucket or the last duplicate. Different core outcomes/models count separately;
  // advanced/full, users and remarks do not split otherwise identical evidence.
  // Legacy receipts whose reports expired have no model: never guess/merge them.
  const { results } = await db.prepare(`WITH RECURSIVE eligible AS (
    SELECT *,json_array(site_url,NULLIF(TRIM(model),''),
      CASE WHEN NULLIF(TRIM(model),'') IS NULL THEN run_id END,
      outcome,fingerprint_outcome,intelligence_outcome) AS group_key
    FROM ranking_receipts WHERE admitted=1 AND active=1 AND mode IN ('advanced','full') AND scoring_version=?
  ), ordered AS (
    SELECT *,ROW_NUMBER() OVER (PARTITION BY group_key ORDER BY reviewed_at,run_id) AS position FROM eligible
  ), folded(group_key,position,anchor,counted) AS (
    SELECT group_key,position,reviewed_at,1 FROM ordered WHERE position=1
    UNION ALL
    SELECT r.group_key,r.position,
      CASE WHEN julianday(r.reviewed_at)<julianday(f.anchor,'+6 hours') THEN f.anchor ELSE r.reviewed_at END,
      CASE WHEN julianday(r.reviewed_at)<julianday(f.anchor,'+6 hours') THEN 0 ELSE 1 END
    FROM ordered r JOIN folded f ON r.group_key=f.group_key AND r.position=f.position+1
  ) SELECT site_url,SUM(counted) AS samples,
    SUM(counted*(outcome='match')) AS matches,
    SUM(counted*(fingerprint_outcome='match')) AS fingerprint_passes, SUM(counted*(fingerprint_outcome!='insufficient')) AS fingerprint_samples,
    SUM(counted*(intelligence_outcome='pass')) AS intelligence_passes, SUM(counted*(intelligence_outcome!='insufficient')) AS intelligence_samples,
    MAX(reviewed_at) AS updated_at FROM ordered r JOIN folded f ON r.group_key=f.group_key AND r.position=f.position
    GROUP BY site_url`).bind(assessmentVersion).all<{
    site_url: string; samples: number; matches: number; fingerprint_passes:number; fingerprint_samples:number;
    intelligence_passes:number; intelligence_samples:number; updated_at: string;
  }>();
  const entries = await Promise.all(results.map(async row => ({
    id: (await digest(row.site_url)).slice(0,16), siteUrl: row.site_url,
    samples: row.samples,
    fingerprintPassRate:row.fingerprint_samples?100*row.fingerprint_passes/row.fingerprint_samples:null,
    intelligencePassRate:row.intelligence_samples?100*row.intelligence_passes/row.intelligence_samples:null,
    fingerprintSamples:row.fingerprint_samples,intelligenceSamples:row.intelligence_samples,
    matchRate: 100 * row.matches / row.samples, updatedAt: row.updated_at,
  })));
  return entries.sort((a,b) => b.matchRate - a.matchRate || b.samples - a.samples || a.siteUrl.localeCompare(b.siteUrl));
}

/** Request success is separate from whether the model passed a detection check. */
export function sampleSuccessRate(runs: Pick<Run, 'results' | 'sampling' | 'testResults'>[]): number | null {
  const { attempts, successful } = requestCounts(runs);
  return attempts ? 100 * successful / attempts : null;
}
