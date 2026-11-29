import type { LeaderboardEntry, Run } from '../shared/types';
import { assessmentVersion, combineCoreResults } from '../shared/assessment';
import { publicAddress } from './site-address';
import { digest } from './probes';

export const rankingLimits = { day: 3, week: 7, month: 20 } as const;
export const rankingLimitNote = '已达本站上榜次数限制（日 3 / 周 7 / 月 20），本次结果未计入榜单。';

/** Calendar periods in Asia/Shanghai. Weeks start on Monday. */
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

export function requestCounts(runs: Pick<Run, 'results' | 'sampling'>[]) {
  let attempts = 0, successful = 0;
  for (const run of runs) {
    for (const [index, result] of run.results.entries()) {
      if(result.skipped)continue;
      attempts += Math.max(1, run.sampling?.[index]?.attempt ?? 1);
      if (result.status !== 'error' && result.status !== 'unknown') successful++;
    }
  }
  return { attempts, successful };
}

/** Append these to the transaction that saves a terminal run. The conditional
 * INSERT checks every quota in one SQL statement, even for concurrent callers.
 * A receipt (including a quota rejection) is immutable and keyed by run ID. */
export function automaticReviewStatements(db: D1Database, run: Run, now = new Date()) {
  const outcome = rankingOutcome(run);
  if (outcome === 'insufficient' || !['private', 'pending'].includes(run.reviewStatus)) return [];
  const site = publicAddress(run.baseUrl);
  if (!/^https?:\/\//.test(site)) return [];
  const { day, week, month } = rankingPeriods(now);
  const { attempts, successful } = requestCounts([run]);
  return [
    db.prepare(`INSERT OR IGNORE INTO ranking_receipts
      (run_id,site_url,reviewed_at,day,week,month,outcome,requests,successful,mode,scoring_version,fingerprint_outcome,intelligence_outcome,admitted)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?, CASE WHEN
        (SELECT COUNT(*) FROM ranking_receipts WHERE site_url=? AND day=? AND admitted=1 AND (mode IS NULL OR mode!='quick')) < ? AND
        (SELECT COUNT(*) FROM ranking_receipts WHERE site_url=? AND week=? AND admitted=1 AND (mode IS NULL OR mode!='quick')) < ? AND
        (SELECT COUNT(*) FROM ranking_receipts WHERE site_url=? AND month=? AND admitted=1 AND (mode IS NULL OR mode!='quick')) < ?
      THEN 1 ELSE 0 END
      WHERE EXISTS(SELECT 1 FROM runs WHERE id=? AND status='completed' AND review_status IN ('private','pending'))`)
      .bind(run.id, site, now.toISOString(), day, week, month, outcome, attempts, successful,
        run.mode!, assessmentVersion, run.assessment!.identity, run.assessment!.intelligence,
        site, day, rankingLimits.day, site, week, rankingLimits.week, site, month, rankingLimits.month, run.id),
    db.prepare(`UPDATE runs SET
      review_status=CASE WHEN (SELECT admitted FROM ranking_receipts WHERE run_id=?)=1 THEN 'approved' ELSE 'private' END,
      data=json_set(data,'$.reviewStatus',CASE WHEN (SELECT admitted FROM ranking_receipts WHERE run_id=?)=1 THEN 'approved' ELSE 'private' END,
        '$.reviewNote',CASE WHEN (SELECT admitted FROM ranking_receipts WHERE run_id=?)=1 THEN '自动审核通过' ELSE ? END)
      WHERE id=? AND review_status IN ('private','pending') AND EXISTS(SELECT 1 FROM ranking_receipts WHERE run_id=?)`)
      .bind(run.id, run.id, run.id, rankingLimitNote, run.id, run.id),
  ];
}

export async function refreshReview(db: D1Database, run: Run) {
  const row = await db.prepare("SELECT review_status AS status,json_extract(data,'$.reviewNote') AS note FROM runs WHERE id=?")
    .bind(run.id).first<{ status: Run['reviewStatus']; note: string }>();
  if (row) { run.reviewStatus = row.status; run.reviewNote = row.note; }
}

export async function leaderboard(db: D1Database): Promise<LeaderboardEntry[]> {
  const { results } = await db.prepare(`SELECT site_url, COUNT(*) AS samples,
    SUM(outcome='match') AS matches,
    SUM(fingerprint_outcome='match') AS fingerprint_passes, SUM(fingerprint_outcome!='insufficient') AS fingerprint_samples,
    SUM(intelligence_outcome='pass') AS intelligence_passes, SUM(intelligence_outcome!='insufficient') AS intelligence_samples,
    MAX(reviewed_at) AS updated_at FROM ranking_receipts
    WHERE admitted=1 AND active=1 AND mode IN ('advanced','full') AND scoring_version=? GROUP BY site_url`).bind(assessmentVersion).all<{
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
export function sampleSuccessRate(runs: Pick<Run, 'results' | 'sampling'>[]): number | null {
  const { attempts, successful } = requestCounts(runs);
  return attempts ? 100 * successful / attempts : null;
}
