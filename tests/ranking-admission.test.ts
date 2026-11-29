import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile, readdir } from 'node:fs/promises';
import { automaticReviewStatements, leaderboard, rankingPeriods, refreshReview } from '../server/leaderboard';
import { assessDetection } from '../shared/assessment';
import type { Run } from '../shared/types';

let mf: Miniflare, db: D1Database;
beforeAll(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({ modules:true,
    script:'export default {fetch(){return new Response("test")}}', d1Databases:['DB','LEGACY'] }));
  db = await mf.getD1Database('DB') as unknown as D1Database;
  for (const name of (await readdir('drizzle')).filter(n=>n.endsWith('.sql')).sort()) {
    for (const sql of (await readFile('drizzle/'+name,'utf8')).split('--> statement-breakpoint')) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
});
afterAll(async () => { await mf?.dispose(); });
beforeEach(async () => { await db.batch([db.prepare('DELETE FROM runs'), db.prepare('DELETE FROM ranking_receipts')]); });

async function detect(at: string, options: {outcome?: string; model?: string; site?: string; remark?: string; retry?: number; state?: string; mode?: 'quick'|'advanced'|'full'; intelligence?:number|null} = {}) {
  const outcome = options.outcome ?? 'match';
  const id = crypto.randomUUID();
  const run = { id, model:options.model??'model', mode:options.mode??'advanced', aig:{identityStatus:options.outcome??'match',intelligence:{passed:(options.intelligence??10)*2,total:20,graded:20,status:options.intelligence===null?'insufficient':(options.intelligence??10)>=8?'pass':'fail'}}, status:options.state ?? 'completed', reviewStatus:'private', reviewNote:'',
    baseUrl: options.site ?? 'https://relay.example/v1', providerName:options.remark ?? '私人备注',
    fingerprint:{verdict: outcome === 'suspected' ? 'insufficient' : outcome,
      model: outcome === 'insufficient' ? null : 'candidate', valid_samples:outcome === 'insufficient' ? 0 : 3},
    results: Array.from({length:3}, () => ({status:'observed'})),
    sampling:[{attempt:options.retry ?? 1},{attempt:1},{attempt:1}],
  } as Run;
  run.assessment=assessDetection(run);
  await db.prepare(`INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,data,created_at,updated_at)
    VALUES(?,'owner',?,?,'openai','quick','v1',?,?,?,?)`).bind(id,run.providerName,run.model,run.status,JSON.stringify(run),at,at).run();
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
  it('excludes insufficient or unfinished work', async () => {
    for (const options of [{outcome:'insufficient'},{state:'running'},{state:'cancelled'},{mode:'quick' as const},{intelligence:null}]) {
      expect((await detect('2026-11-23T01:00:00Z',options)).reviewStatus).toBe('private');
    }
    expect((await db.prepare('SELECT COUNT(*) AS n FROM ranking_receipts').first<{n:number}>())?.n).toBe(0);
    expect((await detect('2026-11-23T01:00:00Z')).reviewStatus).toBe('approved');
  });
  it('stores all concurrent results idempotently but counts identical evidence only once', async () => {
    const runs = await Promise.all(Array.from({length:10}, (_,i) => detect('2026-11-23T01:00:00Z',{remark:'user'+i})));
    expect(runs.every(r=>r.reviewStatus==='approved')).toBe(true);
    await db.batch(automaticReviewStatements(db,{...runs[0],reviewStatus:'private'},new Date('2026-11-24T01:00:00Z')));
    expect((await db.prepare('SELECT COUNT(*) n FROM ranking_receipts').first<{n:number}>())?.n).toBe(10);
    expect((await leaderboard(db))[0]).toMatchObject({samples:1,fingerprintPassRate:100,intelligencePassRate:100});
  });
  it('uses first-result six-hour windows without sliding or calendar buckets', async () => {
    for(const at of ['2026-11-23T15:59:00.000Z','2026-11-23T16:01:00.000Z','2026-11-23T21:58:59.999Z'])await detect(at);
    expect((await leaderboard(db))[0].samples).toBe(1);
    await detect('2026-11-23T21:59:00.000Z');
    expect((await leaderboard(db))[0].samples).toBe(2);
    await detect('2026-11-24T02:00:00.000Z');
    expect((await leaderboard(db))[0].samples).toBe(2);
    await detect('2026-11-24T03:59:00.000Z');
    expect((await leaderboard(db))[0].samples).toBe(3);
  });
  it('counts different core results immediately and separates models but not modes or remarks',async()=>{
    const at='2026-11-23T01:00:00Z';
    await detect(at);
    await detect(at,{mode:'full',remark:'another user',intelligence:9});
    await detect(at,{outcome:'mismatch'});
    await detect(at,{intelligence:7});
    await detect(at,{outcome:'suspected'});
    await detect(at,{model:'other-model'});
    const [row]=await leaderboard(db);
    expect(row).toMatchObject({samples:5,matchRate:40,fingerprintPassRate:60,intelligencePassRate:80});
    await detect(at,{site:'https://other.example/v1'});
    expect(await leaderboard(db)).toHaveLength(2);
  });
  it('keeps every distinct window beyond old daily, weekly and monthly quotas after history expires', async () => {
    for(let i=0;i<25;i++)await detect(new Date(Date.UTC(2026,10,23)+i*6*3600000).toISOString(),{outcome:i%2?'match':'mismatch'});
    await db.prepare('DELETE FROM runs').run();
    expect((await leaderboard(db))[0]).toMatchObject({samples:25,matchRate:48,fingerprintPassRate:48,intelligencePassRate:100});
    expect((await detect('2026-11-29T01:00:00Z',{outcome:'mismatch'})).reviewStatus).toBe('approved');
    expect((await leaderboard(db))[0].samples).toBe(25);
  });
  it('withdrawal recomputes effective evidence and cannot republish the withdrawn receipt', async () => {
    const first=await detect('2026-11-23T01:00:00Z');
    const duplicate=await detect('2026-11-23T02:00:00Z');
    await detect('2026-11-23T03:00:00Z',{outcome:'mismatch'});
    const withdraw=async(id:string)=>db.batch([
      db.prepare('UPDATE ranking_receipts SET active=0 WHERE run_id=?').bind(id),
      db.prepare("UPDATE runs SET review_status='rejected' WHERE id=?").bind(id),
    ]);
    await withdraw(first.id);
    expect((await leaderboard(db))[0]).toMatchObject({samples:2,matchRate:50});
    await withdraw(duplicate.id);
    await db.batch(automaticReviewStatements(db,{...first,reviewStatus:'private'}));
    expect((await leaderboard(db))[0]).toMatchObject({samples:1,matchRate:0});
    expect((await db.prepare('SELECT active FROM ranking_receipts WHERE run_id=?').bind(first.id).first<{active:number}>())?.active).toBe(0);
  });
  it('counts intervening failures without letting repeated passing results dilute them',async()=>{
    await detect('2026-11-23T01:00:00Z');
    await detect('2026-11-23T02:00:00Z',{outcome:'mismatch',intelligence:7});
    for(let i=0;i<5;i++)await detect('2026-11-23T03:00:00Z');
    expect((await leaderboard(db))[0]).toMatchObject({samples:2,matchRate:50,fingerprintPassRate:50,intelligencePassRate:50});
    await detect('2026-11-23T07:00:00Z');
    const [row]=await leaderboard(db);expect(row.samples).toBe(3);expect(row.matchRate).toBeCloseTo(200/3);
  });
  it('migrates quota-excluded evidence without rewriting scores or restoring withdrawals',async()=>{
    const legacy=await mf.getD1Database('LEGACY') as unknown as D1Database;
    for(const name of (await readdir('drizzle')).filter(n=>n.endsWith('.sql')&&!n.startsWith('0004')).sort()){
      for(const sql of (await readFile('drizzle/'+name,'utf8')).split('--> statement-breakpoint'))if(sql.trim())await legacy.prepare(sql).run();
    }
    for(const [id,active,version,withReport] of [
      ['quota-a',1,'dual-core-aig-gsm8k-v1',true],['quota-b',1,'dual-core-aig-gsm8k-v1',true],
      ['withdrawn',0,'dual-core-aig-gsm8k-v1',true],['old',1,null,true],
      ['expired-a',1,'dual-core-aig-gsm8k-v1',false],['expired-b',1,'dual-core-aig-gsm8k-v1',false],
    ] as const){
      const data={reviewStatus:active?'private':'rejected',reviewNote:'old note',assessment:{version,identity:'match',intelligence:'pass',overall:'match'}};
      if(withReport)await legacy.prepare(`INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,review_status,data,created_at,updated_at)
        VALUES(?,'owner','remark','model','openai','standard','v2','completed',?,?,?,?)`).bind(id,data.reviewStatus,JSON.stringify(data),'2026-11-23T01:00:00Z','2026-11-23T01:00:00Z').run();
      await legacy.prepare(`INSERT INTO ranking_receipts(run_id,site_url,reviewed_at,day,week,month,outcome,requests,successful,admitted,active,mode,scoring_version,fingerprint_outcome,intelligence_outcome)
        VALUES(?,'https://relay.example','2026-11-23T01:00:00Z','2026-11-23','2026-11-23','2026-11','match',3,3,0,?,'advanced',?,'match','pass')`).bind(id,active,version).run();
    }
    for(const sql of (await readFile('drizzle/0004_ranking_six_hour_results.sql','utf8')).split('--> statement-breakpoint'))if(sql.trim())await legacy.prepare(sql).run();
    expect((await leaderboard(legacy))[0]).toMatchObject({samples:3,matchRate:100});
    const read=async(id:string)=>legacy.prepare('SELECT model,admitted,active FROM ranking_receipts WHERE run_id=?').bind(id).first();
    expect(await read('quota-a')).toEqual({model:'model',admitted:1,active:1});
    expect(await read('withdrawn')).toEqual({model:'model',admitted:0,active:0});
    expect(await read('expired-a')).toEqual({model:null,admitted:1,active:1});
    const saved=await legacy.prepare("SELECT data FROM runs WHERE id='quota-a'").first<{data:string}>();
    expect(JSON.parse(saved!.data)).toEqual({reviewStatus:'approved',reviewNote:'自动审核通过',assessment:{version:'dual-core-aig-gsm8k-v1',identity:'match',intelligence:'pass',overall:'match'}});
  });
});
