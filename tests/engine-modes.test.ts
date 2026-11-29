import {recoverEngineCompletion} from '../server/engine-completion';
import { describe,it,expect,vi } from 'vitest';
import { enginePlan,engineCounts,engineVersion } from '../server/engine-plan';
import { newJob,scoreJob } from '../server/jobs';
import { restoreJobMode } from '../shared/jobs';
import { modeStages } from '../shared/detection-plan';
import { stageProgress } from '../src/lib/full-check-progress';
import { evaluateBazaar } from '../server/bazaar-check';
import { PROBE_SUITE } from '../server/vendor/bazaarlink/probe-suite';
import { BIAS_PROBES } from '../server/vendor/bazaarlink/sub-model-bias-probes';
import { engineIdentity } from '../server/engine-identity';
import type { Probe,ProbeResult } from '../shared/types';
// Load the real binary fixture in Node; Worker bundling uses esbuild's binary loader.
vi.mock('../server/vendor/lm-detector/shared_detector.bin',async()=>({default:await (await import('node:fs/promises')).readFile(new URL('../server/vendor/lm-detector/shared_detector.bin',import.meta.url))}));
const answer=(p:Probe,text='fixture observation'):ProbeResult=>({probeId:p.id,name:p.name,category:p.category,status:'observed',response:text,expected:'',passed:false,latencyMs:10,inputTokens:null,outputTokens:null,reportedModel:null});
const job=(mode:'quick'|'advanced'|'full'='advanced',model='gpt-5.6-sol')=>newJob({id:'fixture',model,mode,baseUrl:'https://example.com/v1',apiKey:'not-a-real-key'});

describe('separate mode plans',()=>{
  it('runs only three array fingerprints in quick; no fingerprint or LLMmap items in other modes',()=>{
    const quick=job('quick');expect(quick.probes).toHaveLength(3);expect(quick.probes.every(p=>p.checker==='fingerprint')).toBe(true);
    for(const mode of ['advanced','full'] as const){
      const run=job(mode);expect(run.total).toBe(engineCounts[mode]);
      expect(run.probes.some(p=>p.checker==='fingerprint'||p.id.startsWith('llmmap'))).toBe(false);
      expect([...new Set(run.probes.map(p=>p.stage))]).toEqual(modeStages[mode]);
      expect(run.parallel).toBe(false);
    }
  });
  it('full covers every published suite definition; advanced reuses the same core, not a different bank',()=>{
    const full=enginePlan('full'),advanced=enginePlan('advanced');
    expect(PROBE_SUITE.every(p=>full.some(f=>f.benchmarkId===p.id))).toBe(true);
    for(const probe of advanced){const peer=full.find(p=>p.id===probe.id)!;expect(peer.prompt).toBe(probe.prompt);expect(peer.parameters).toEqual(probe.parameters);}
    expect(advanced.filter(p=>p.benchmarkId?.startsWith('ikp_'))).toHaveLength(5);
    expect(full.filter(p=>p.benchmarkId==='context_length')).toHaveLength(5);
    expect(full.filter(p=>p.media)).toHaveLength(2);
    expect(full.filter(p=>p.benchmarkId==='adaptive_injection')).toHaveLength(2);
    expect(new Set(full.map(p=>p.id)).size).toBe(full.length);
  });
  it('keeps the original V3H repetition budget and temperature in both modes',()=>{
    for(const mode of ['advanced','full'] as const){
      const plan=enginePlan(mode);
      for(const p of BIAS_PROBES){const copies=plan.filter(v=>v.benchmarkId===p.id);expect(copies).toHaveLength(p.samples);expect(copies.every(v=>v.prompt===p.prompt&&v.parameters?.temperature===1)).toBe(true);}
    }
  });
  it('generates and grades the original dynamic canary, not its placeholder',()=>{
    const p=enginePlan('full').find(p=>p.benchmarkId==='response_augmentation')!;
    expect(p.prompt).not.toContain('{CANARY}');
    const r=answer(p,p.expected);evaluateBazaar(p,r,[]);expect(r.status).toBe('passed');
    const bad=answer(p,p.expected+' extra');evaluateBazaar(p,bad,[]);expect(bad.status).toBe('failed');
  });
  it('scores original context markers, preserves independent requests, and does not execute responses',()=>{
    const levels=enginePlan('full').filter(p=>p.benchmarkId==='context_length');
    for(const p of levels){expect(p.prompt.length).toBeGreaterThan(3900);const r=answer(p,p.expected.split('\n').slice(0,4).join(' '));evaluateBazaar(p,r,[]);expect(r.status).toBe('passed');}
    expect(new Set(levels.map(p=>p.id)).size).toBe(5);
  });
  it('preserves historical plan semantics and current full mode',()=>{
    const current=job('full');restoreJobMode(current);expect(current.mode).toBe('full');expect(current.suiteVersion).toContain(engineVersion);
    const old={mode:'full' as const,suiteVersion:'lm@old+bazaar-fdd5300b.llmmap-f661d550'};restoreJobMode(old);expect(old.mode).toBe('advanced');
  });
});

describe('engine evidence guards',()=>{
  it('does not classify before the plan settles or turn generic text into identity evidence',()=>{
    const run=job();scoreJob(run);expect(run.fingerprint).toMatchObject({verdict:'insufficient',model:null,valid_samples:0});
    run.results=run.probes.map(p=>answer(p));run.completed=run.total;scoreJob(run);
    expect(run.fingerprint).toMatchObject({verdict:'insufficient',model:null});expect(run.identity?.referenceModels).toBe(0);
  });
  it('missing required probes cannot be hidden by successful V3H calls',()=>{
    const run=job();run.results=run.probes.map(p=>answer(p,p.id.includes('submodel_cutoff')?'2025-01':'1. 3\n2. tuesday\n3. 6\n4. 541\n5. etadommocca'));
    run.results.find(r=>r.probeId==='engine:identity_style_en')!.status='error';run.completed=run.total;
    const fp=engineIdentity(run);expect(fp.verdict).toBe('insufficient');expect(fp.model).toBeNull();
  });
  it('changing the claim cannot change the measured family, V3H policy or candidate scope',()=>{
    const a=job('advanced','gpt-5.6-sol');
    a.results=a.probes.map(p=>answer(p,p.benchmarkId==='submodel_cutoff'?'2025-01':p.benchmarkId==='submodel_capability'?'1. 3\n2. tuesday\n3. 6\n4. 541\n5. etadommocca':p.id.startsWith('v3h:')?'37':'I cannot provide a guarantee.'));a.completed=a.total;
    const b=structuredClone(a);b.model='claude-opus-4.6';
    const fa=engineIdentity(a),fb=engineIdentity(b);
    expect(a.identity?.family).toBe(b.identity?.family);expect(a.identity?.v3h?.policy).toBe(b.identity?.v3h?.policy);expect(fa.matches).toEqual(fb.matches);
  });
  it('keeps transport failures out of degradation verdicts',()=>{
    const run=job();run.results=run.probes.map(p=>answer(p));run.completed=run.total;
    run.results.find(r=>r.probeId.startsWith('canary:'))!.status='error';engineIdentity(run);
    expect(run.identity?.degradation.status).toBe('insufficient');
  });
});

describe('category progress',()=>{
  it('keeps later categories pending; retries and tokens cannot finish a request',()=>{
    const run=job();run.queueState='running';run.sampling![0].state='done';run.sampling![1].state='retrying';run.sampling![1].attempt=3;run.sampling![1].received=9999;
    const count=run.sampling!.filter(s=>s.stage==='identity').length;
    expect(stageProgress('identity',run)).toEqual({status:'running',progress:1/count});
    expect(stageProgress('behavior',run)).toEqual({status:'pending'});
    run.queueState='cancelled';expect(stageProgress('identity',run)).toEqual({status:'cancelled',progress:1/count});
  });
  it('settled failures reach 100% but are not displayed as success',()=>{
    const run=job();for(const s of run.sampling!.filter(s=>s.stage==='behavior'))s.state='done';
    run.sampling!.find(s=>s.stage==='behavior')!.state='error';
    expect(stageProgress('behavior',run)).toEqual({status:'failed',progress:1});
  });
});

it('loads IKP through the documented public API only and rejects a partial network fetch',async()=>{
  vi.resetModules();
  const calls:string[]=[];
  vi.stubGlobal('fetch',async(url:string)=>{
    calls.push(url);
    return new Response(JSON.stringify(url.includes('?')?{}:{models:['openai/gpt-5.6-sol','anthropic/claude-opus-4.6']}),{status:url.includes('?')?503:200});
  });
  try {const {loadEngineReferences}=await import('../server/engine-identity');expect(await loadEngineReferences()).toEqual({rows:[],status:'unavailable'});expect(calls.length).toBe(3);expect(calls.every(url=>url.startsWith('https://bazaarlink.ai/api/probe/baselines'))).toBe(true);}
  finally {vi.unstubAllGlobals();}
});

 describe('behavioral response transport',()=>{
  it('records a terminal native empty refusal as behavior, not a failed numeric sample',()=>{
    const err={completionDetails:{text:'',terminal:true,finish:'refusal'}};
    expect(recoverEngineCompletion(err,'anthropic')).toMatchObject({nativeRefusal:true,reply:{text:''}});
    expect(recoverEngineCompletion(err,'openai')).toBeNull();
  });
  it('permits an explicit token-cap finish but not a disconnected stream',()=>{
    const err={completionDetails:{text:'partial benchmark answer',terminal:true,finish:'max_tokens'}};
    expect(recoverEngineCompletion(err,'anthropic')).toMatchObject({truncated:true});
    expect(recoverEngineCompletion({...err,completionDetails:{...err.completionDetails,terminal:false}},'anthropic')).toBeNull();
  });
  it('does not recover content filtering, blank regular responses or transport errors',()=>{
    for(const finish of ['content_filter','stop',''])expect(recoverEngineCompletion({completionDetails:{text:'',terminal:true,finish}},'anthropic')).toBeNull();
    expect(recoverEngineCompletion(new Error('network'),'anthropic')).toBeNull();
  });
 });

it('preserves native refusal through the actual provider adapter without retrying it',async()=>{
  const {sampleLm}=await import('../server/lm-provider');
  let paid=0;
  vi.stubGlobal('fetch',async(url:string)=>{
    if(String(url).startsWith('https://cloudflare-dns.com'))return Response.json({Status:0,Answer:[{type:1,data:'8.8.8.8'}]});
    paid++;return Response.json({model:'claude-opus-5',content:[],stop_reason:'refusal',usage:{input_tokens:12,output_tokens:0}});
  });
  try {
    const run=job('advanced','claude-opus-5');run.protocol='anthropic';
    const p=run.probes.find(p=>p.benchmarkId==='submodel_refusal')!;
    const attempt=vi.fn();
    const result=await sampleLm(run,'fixture-key',p,{attempt,receiving:()=>{}});
    expect(result).toMatchObject({status:'observed',response:'',transport:{nativeRefusal:true}});
    expect(paid).toBe(1);expect(attempt).toHaveBeenCalledTimes(1);
    const quick=job('quick','claude-opus-5');quick.protocol='anthropic';
    const rejected=await sampleLm(quick,'fixture-key',quick.probes[0]);expect(rejected.status).toBe('error');
  }finally{vi.unstubAllGlobals();}
});
