import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { automaticReviewStatements, leaderboard, rankingPeriods, refreshReview } from '../server/leaderboard';
import { assessDetection } from '../shared/assessment';
import type { Run } from '../shared/types';

let mf: Miniflare, db: D1Database;
beforeAll(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({ modules:true,
    script:'export default {fetch(){return new Response("test")}}', d1Databases:['DB'] }));
  db = await mf.getD1Database('DB') as unknown as D1Database;
  for (const name of ['0000_initial.sql','0001_job_queue.sql','0002_automatic_ranking.sql','0003_dual_core_ranking.sql']) {
    for (const sql of (await readFile('drizzle/'+name,'utf8')).split('--> statement-breakpoint')) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
});
afterAll(async () => { await mf?.dispose(); });
beforeEach(async () => { await db.batch([db.prepare('DELETE FROM runs'), db.prepare('DELETE FROM ranking_receipts')]); });

async function detect(at: string, options: {outcome?: string; site?: string; remark?: string; retry?: number; state?: string; mode?: 'quick'|'advanced'|'full'; intelligence?:number|null} = {}) {
  const outcome = options.outcome ?? 'match';
  const id = crypto.randomUUID();
  const run = { id, mode:options.mode??'advanced', identity:{degradation:{passed:options.intelligence??10,total:10,status:options.intelligence===null?'insufficient':(options.intelligence??10)>=8?'healthy':'degraded'}}, status:options.state ?? 'completed', reviewStatus:'private', reviewNote:'',
    baseUrl: options.site ?? 'https://relay.example/v1', providerName:options.remark ?? '私人备注',
    fingerprint:{verdict: outcome === 'suspected' ? 'insufficient' : outcome,
      model: outcome === 'insufficient' ? null : 'candidate', valid_samples:outcome === 'insufficient' ? 0 : 3},
    results: Array.from({length:3}, () => ({status:'observed'})),
    sampling:[{attempt:options.retry ?? 1},{attempt:1},{attempt:1}],
  } as Run;
  run.assessment=assessDetection(run);
  await db.prepare(`INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,data,created_at,updated_at)
    VALUES(?,'owner',?,'model','openai','quick','v1',?,?,?,?)`).bind(id,run.providerName,run.status,JSON.stringify(run),at,at).run();
  const statements = automaticReviewStatements(db,run,new Date(at));
  if (statements.length) await db.batch(statements);
  await refreshReview(db,run);
  return run;
}

describe('automatic ranking admissions', () => {
  it('excludes quick tests even with passing core data and preserves separate report pass rates',async()=>{
    for(let i=0;i<4;i++)expect((await detect('2026-11-23T01:00:00Z',{mode:'quick'})).reviewStatus).toBe('private');
    expect((await leaderboard(db))).toEqual([]);
    const first=await detect('2026-11-23T01:00:00Z',{mode:'advanced',intelligence:7,retry:3});
    const second=await detect('2026-11-23T01:00:00Z',{mode:'full',outcome:'mismatch',intelligence:10});
    const third=await detect('2026-11-23T01:00:00Z',{mode:'full',outcome:'suspected',intelligence:10});
    expect([first,second,third].map(r=>r.reviewStatus)).toEqual(['approved','approved','approved']);
    const [row]=await leaderboard(db);
    expect(row.matchRate).toBe(0);expect(row.fingerprintPassRate).toBeCloseTo(100/3);expect(row.intelligencePassRate).toBeCloseTo(200/3);
    expect(row).toMatchObject({samples:3,fingerprintSamples:3,intelligenceSamples:3});
  });
  it('excludes unknown dimensions from their denominator and keeps receipts after report expiry',async()=>{
    await detect('2026-11-23T01:00:00Z',{outcome:'mismatch',intelligence:null});
    await detect('2026-11-23T01:00:00Z',{outcome:'insufficient',intelligence:4});
    await db.prepare('DELETE FROM runs').run();
    expect((await leaderboard(db))[0]).toMatchObject({samples:2,matchRate:0,fingerprintPassRate:0,intelligencePassRate:0,fingerprintSamples:1,intelligenceSamples:1});
  });
  it('does not reinterpret legacy request availability as new dimension pass rates',async()=>{
    const old=await detect('2026-11-23T01:00:00Z');
    await db.prepare('UPDATE ranking_receipts SET scoring_version=NULL,fingerprint_outcome=NULL,intelligence_outcome=NULL WHERE run_id=?').bind(old.id).run();
    expect(await leaderboard(db)).toEqual([]);
    expect((await db.prepare('SELECT COUNT(*) n FROM ranking_receipts').first<{n:number}>())?.n).toBe(1);
  });
  it('uses Shanghai midnight, Monday weeks and calendar months including year rollover', () => {
    expect(rankingPeriods(new Date('2026-11-29T15:59:59Z'))).toEqual({day:'2026-11-29',week:'2026-11-23',month:'2026-11'});
    expect(rankingPeriods(new Date('2026-11-29T16:00:00Z'))).toEqual({day:'2026-11-30',week:'2026-11-30',month:'2026-11'});
    expect(rankingPeriods(new Date('2026-12-31T16:00:00Z'))).toEqual({day:'2027-01-01',week:'2026-12-28',month:'2027-01'});
  });
  it('admits match, mismatch and suspected, merges remarks and counts retries', async () => {
    for (const [i,outcome] of ['match','mismatch','suspected'].entries()) {
      expect((await detect('2026-11-23T01:00:00Z',{outcome,remark:'备注'+i,retry:i === 0 ? 3 : 1,
        site: i === 1 ? 'https://RELAY.example:443/v1/chat/completions' : undefined})).reviewStatus).toBe('approved');
    }
    const rows = await leaderboard(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({siteUrl:'https://relay.example',samples:3});
    expect(rows[0].matchRate).toBeCloseTo(100/3);
    expect(rows[0].fingerprintPassRate).toBeCloseTo(100/3);
    expect(rows[0].intelligencePassRate).toBe(100);
    expect(JSON.stringify(rows)).not.toContain('备注');
  });
  it('does not consume quotas for insufficient or unfinished work', async () => {
    for (const options of [{outcome:'insufficient'},{state:'running'},{state:'cancelled'},{mode:'quick' as const},{intelligence:null}]) {
      expect((await detect('2026-11-23T01:00:00Z',options)).reviewStatus).toBe('private');
    }
    expect((await db.prepare('SELECT COUNT(*) AS n FROM ranking_receipts').first<{n:number}>())?.n).toBe(0);
    expect((await detect('2026-11-23T01:00:00Z')).reviewStatus).toBe('approved');
  });
  it('atomically enforces 3 per day across concurrent users and survives repeat submissions', async () => {
    const runs = await Promise.all(Array.from({length:10}, (_,i) => detect('2026-11-23T01:00:00Z',{remark:'user'+i})));
    expect(runs.filter(r=>r.reviewStatus === 'approved')).toHaveLength(3);
    const excluded = runs.find(r=>r.reviewStatus === 'private')!;
    await db.batch(automaticReviewStatements(db,excluded,new Date('2026-11-24T01:00:00Z')));
    await refreshReview(db,excluded);
    expect(excluded.reviewStatus).toBe('private');
    expect(excluded.reviewNote).toContain('上榜次数限制');
    expect((await leaderboard(db))[0].samples).toBe(3);
    expect((await detect('2026-11-23T16:00:00Z')).reviewStatus).toBe('approved');
    expect((await detect('2026-11-23T01:00:00Z',{site:'https://other.example/v1'})).reviewStatus).toBe('approved');
  });
  it('enforces 7 per week and 20 per month without deleting counts with public history', async () => {
    for (const day of [2,3,4,9,10,11,16,17,18]) {
      for (let i=0;i<3;i++) await detect(`2026-11-${String(day).padStart(2,'0')}T01:00:00Z`);
    }
    const {results} = await db.prepare('SELECT week,SUM(admitted) AS n FROM ranking_receipts GROUP BY week ORDER BY week').all();
    expect(results.map(r=>r.n)).toEqual([7,7,6]);
    await db.prepare('DELETE FROM runs').run();
    expect((await detect('2026-11-23T01:00:00Z')).reviewStatus).toBe('private');
    expect((await leaderboard(db))[0].samples).toBe(20);
    expect((await detect('2026-11-30T16:00:00Z')).reviewStatus).toBe('approved');
  });
  it('withdrawal removes contributions but cannot reset the quota or republish the receipt', async () => {
    const runs = [];
    for (let i=0;i<3;i++) runs.push(await detect('2026-11-23T01:00:00Z'));
    await db.batch([db.prepare('UPDATE ranking_receipts SET active=0 WHERE run_id=?').bind(runs[0].id),
      db.prepare("UPDATE runs SET review_status='rejected' WHERE id=?").bind(runs[0].id)]);
    expect((await detect('2026-11-23T01:00:00Z')).reviewStatus).toBe('private');
    await db.batch(automaticReviewStatements(db,{...runs[0],reviewStatus:'private'}));
    expect((await leaderboard(db))[0].samples).toBe(2);
  });
});
