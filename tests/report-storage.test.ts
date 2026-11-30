import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { LocalDatabase, migrateLocal } from '../server/native/database';
import { migrateReportStorage } from '../server/native/report-migration';
import { compactReport, summarizeTests } from '../shared/report-summary';
import type { Probe, Run } from '../shared/types';

const rawAnswer = 'private-raw-answer-that-must-never-be-persisted';
function fixture(): Run & {probes:Probe[]} {
  const probes = [
    ...[1,2,3].map(i=>({id:`array-${i}`,name:`数组样本 ${i}`,stage:'random' as const})),
    ...[1,2].map(i=>({id:`identity-${i}`,name:`身份 ${i}`,stage:'identity' as const})),
    ...Array.from({length:80},(_,i)=>({id:`pamela:${i}`,name:`分布 ${i}`,stage:'distribution' as const})),
    ...Array.from({length:20},(_,i)=>({id:`gsm8k:${i}`,name:`推理题 ${i}`,stage:'intelligence' as const})),
  ].map(p=>({...p,category:'consistency' as const,description:'',prompt:'private-prompt',system:'',expected:'private-reference',checker:'aig' as const,enabled:true,quick:false}));
  return {
    id:'historical-report',providerName:'Fixture',baseUrl:'https://relay.example.com/v1',model:'fixture-model',protocol:'openai',
    suite:'standard',suiteVersion:'historical-scoring-v1',baselineId:null,baselineName:'Fixture',
    mode:'advanced',status:'completed',queueState:'completed',reviewStatus:'private',reviewNote:'',
    createdAt:'2026-11-29T00:00:00Z',updatedAt:'2026-11-29T00:01:00Z',completedAt:'2026-11-29T00:01:00Z',
    total:probes.length,completed:probes.length,capabilityScore:90,consistencyScore:97.1,averageLatencyMs:100,
    inputTokens:1000,outputTokens:800,modelMatch:true,evidence:'Preserve the original conclusion',locked:false,
    fingerprint:{verdict:'match',model:'fixture-model',claimed_model:'fixture-model',matches:{'fixture-model':.971},thresholds:{},
      reasons:['historical evidence'],valid_samples:3,planned_samples:3,partial_samples:false,quality_status:'sufficient',scoring_version:'original-v1'},
    probes, sampling:probes.map(p=>({name:p.name,stage:p.stage,state:'done',attempt:1,received:1})),
    results:probes.map((p,i)=>({probeId:p.id,name:p.name,category:p.category,status:p.stage==='intelligence'?'passed':'observed',response:rawAnswer,expected:p.expected,
      passed:p.stage==='intelligence',latencyMs:100,inputTokens:2,outputTokens:1,reportedModel:'fixture-model',
      ...(i===3?{audit:{risk:0,checks:[{name:p.name,passed:null,detail:'Not enough evidence'}]}}:{})})),
  };
}
const directories:string[]=[];
afterEach(async()=>{await Promise.all(directories.splice(0).map(path=>rm(path,{recursive:true,force:true})));});

describe('project-level report retention',()=>{
  it('reduces 105 samples to six projects, removes raw material and preserves scores and versions',()=>{
    const source=fixture(),report=compactReport(source);
    expect(report.testResults).toHaveLength(6);
    expect(report.testResults?.map(item=>[item.name,item.total])).toEqual([
      ['数组样本 1',1],['数组样本 2',1],['数组样本 3',1],['身份交叉核验',2],['多语言分布指纹',80],['数学推理能力',20],
    ]);
    expect(report.testResults?.find(item=>item.id==='identity')?.status).toBe('insufficient');
    expect(report).toMatchObject({results:[],capabilityScore:90,consistencyScore:97.1,suiteVersion:'historical-scoring-v1',fingerprint:source.fingerprint});
    for(const value of [rawAnswer,'private-prompt','private-reference','"sampling"','"probes"','"response"'])expect(JSON.stringify(report)).not.toContain(value);
    expect(source.results[0].response).toBe(rawAnswer);
    expect(compactReport(report)).toEqual(report);
  });
  it('keeps counter-only live progress and distinguishes stopped, skipped, failed and missing evidence',()=>{
    const source=fixture();source.status='running';source.queueState='running';source.results=source.results.slice(0,4);source.completed=4;
    source.results[0].status='error';source.results[1].skipped=true;source.results[1].status='unknown';source.sampling![4].state='receiving';
    const live=compactReport(source);
    expect(live.sampling?.[4].state).toBe('receiving');
    expect(JSON.stringify(live)).not.toContain(rawAnswer);
    expect(live.testResults?.slice(0,4).map(item=>item.status)).toEqual(['error','skipped','observed','running']);
    expect(live.testResults?.[1]).toMatchObject({skipped:1,errors:0,attempts:0});
    const stopped=compactReport({...live,status:'cancelled',queueState:'cancelled'});
    expect(stopped.sampling).toBeUndefined();
    expect(stopped.testResults?.slice(3).every(item=>item.status==='stopped')).toBe(true);
  });
  it('does not turn an unknown response or an unanswered question into a passing test',()=>{
    const source=fixture();source.results.at(-1)!.status='unknown';source.results.at(-1)!.passed=false;
    const math=summarizeTests(source).find(item=>item.id==='intelligence');
    expect(math).toMatchObject({status:'insufficient',errors:1,passed:19});
  });
  it('backs up and compacts historical SQLite data once, retaining metadata and ranking receipts',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'mollyprobe-report-test-'));directories.push(dir);
    const db=new LocalDatabase(join(dir,'database.sqlite'));
    try {
      await migrateLocal(db,'drizzle');
      const source=fixture();
      await db.binding.prepare(`INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,data,created_at,updated_at)
        VALUES(?,'owner','Fixture','fixture-model','openai','standard','historical-scoring-v1','completed',?,?,?)`)
        .bind(source.id,JSON.stringify(source),source.createdAt,source.updatedAt).run();
      const migration=await migrateReportStorage(db,join(dir,'backups'));
      expect(migration.converted).toBe(1);
      const backup=new DatabaseSync(migration.backup!,{readOnly:true});
      try {expect(backup.prepare('SELECT data FROM runs').get()!.data).toContain(rawAnswer);} finally {backup.close();}
      const row=await db.binding.prepare('SELECT data,created_at,updated_at,owner_id FROM runs').first<{data:string;created_at:string;updated_at:string;owner_id:string}>();
      expect(row).toMatchObject({created_at:source.createdAt,updated_at:source.updatedAt,owner_id:'owner'});
      expect(JSON.parse(row!.data)).toEqual(compactReport(source));
      expect(await migrateReportStorage(db,join(dir,'backups'))).toEqual({converted:0});
    } finally {db.close();}
  });
});
