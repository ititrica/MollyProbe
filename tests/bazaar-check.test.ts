import { describe, expect, it } from 'vitest';
import { bazaarPlan, evaluateBazaar, summarizeBazaar } from '../server/bazaar-check';
import { restoreJobMode } from '../shared/jobs';
import { fullPlan } from '../server/full-check';
import type { Run, SampleProgress } from '../shared/types';
import { fullCheckProgress } from '../src/lib/full-check-progress';
import { probeBody } from '../server/lm-provider';
import type { ProbeResult, Probe } from '../shared/types';

const pick=(id:string)=>bazaarPlan().find(p=>p.id===id)!;
const answer=(probe:Probe,text='answer'):ProbeResult=>({probeId:probe.id,name:probe.name,category:probe.category,status:'observed',response:text,expected:'',passed:false,latencyMs:10,inputTokens:null,outputTokens:null,reportedModel:null});

describe('pinned complete benchmark',()=>{
  it('excludes safety probes and expensive opt-in escalations, while keeping original multi-modal and canary probes',()=>{
    const probes=bazaarPlan();
    expect(probes.some(p=>/injection|refusal|censorship|context_length|infra_probe/.test(p.id))).toBe(false);
    expect(probes.filter(p=>p.media)).toHaveLength(2);
    expect(probes.filter(p=>p.id.startsWith('canary:'))).toHaveLength(10);
    expect(probes.filter(p=>p.benchmarkId==='consistency_check')).toHaveLength(2);
    expect(new Set(probes.map(p=>p.id)).size).toBe(probes.length);
  });
  it('preserves original advanced reports without relabeling new full reports',()=>{
    const legacy={mode:'full' as const,suiteVersion:'lm@old+bazaar-fdd5300b.llmmap-f661d550'};restoreJobMode(legacy);
    expect(legacy.mode).toBe('advanced');
    const current={mode:'full' as const,suiteVersion:'lm@new+bazaar-full-fdd5300b-v1'};restoreJobMode(current);expect(current.mode).toBe('full');
  });
  it.each([['30883',true],['30884',false],['The answer is 30883',false]])('scores the public exact-answer canary: %s', (text,passed)=>{
    const probe=pick('canary:math-mul'),result=answer(probe,text as string);evaluateBazaar(probe,result,[]);
    expect(result.passed).toBe(passed);expect(result.status).toBe(passed?'passed':'failed');
  });
  it('does not mistake unavailable usage, private thinking, or missing cache headers for success',()=>{
    for(const id of ['token_inflation','thinking_block','cache_detection']){
      const probe=pick('bazaar:'+id),result=answer(probe);evaluateBazaar(probe,result,[]);
      expect(result.status).toBe('observed');expect(result.passed).toBe(false);
    }
  });
  it('does not grade private response protocols against OpenAI SSE',()=>{
    const probe=pick('bazaar:sse_compliance'),result=answer(probe);
    result.transport={protocol:'anthropic',streamed:true,reasoning:false};evaluateBazaar(probe,result,[]);
    expect(result.status).toBe('observed');
    result.transport.protocol='openai';result.transport.sse=false;evaluateBazaar(probe,result,[]);
    expect(result.status).toBe('failed');
  });
  it('preserves failed requests and keeps missing independent judge scores as an interval',()=>{
    const job={probes:[...fullPlan(),...bazaarPlan()],results:[]} as unknown as Run & {probes:Probe[]},p=pick('bazaar:code_gen'),r=answer(p);evaluateBazaar(p,r,[]);
    const failed=answer(pick('canary:math-mul'));failed.status='error';
    job.results=[r,failed];const score=summarizeBazaar(job);
    expect(score).toMatchObject({low:0,high:50,ungraded:1,graded:1,failedRequests:1});
    expect(r.comparison).toContain('待独立评审');
  });
  it('does not classify two repeated random answers as proven caching',()=>{
    const first=pick('bazaar:consistency_check:1'),second=pick('bazaar:consistency_check:2');
    const r=answer(second,'123');evaluateBazaar(second,r,[answer(first,'123')]);
    expect(r.status).toBe('observed');expect(r.comparison).toContain('证据不足');
  });
  it('progress separates advanced completion from a running full stage and does not count retries',()=>{
    const probes=[...fullPlan(),...bazaarPlan()];
    const job={total:80,completed:12,completedAt:null,model:'fixture',queueState:'running' as const,sampling:[...Array.from({length:3},()=>({name:'fingerprint'})),...probes].map(p=>({name:p.name,stage:'stage' in p?p.stage:undefined,state:'pending',attempt:1,received:0})) as SampleProgress[]};
    job.sampling!.forEach((s,i)=>{s.state=i<12?'done':i===12?'retrying':'pending';});
    expect(fullCheckProgress('full',job)).toEqual({status:'done',progress:1});
    expect(fullCheckProgress('full',job,false,'full').progress).toBeCloseTo(1/69);
    expect(fullCheckProgress('advanced',undefined,false,'full').status).toBe('skipped');
  });
  it.each(['openai','responses','anthropic'] as const)('maps original media and system instructions into %s',protocol=>{
    const probe=pick('bazaar:multimodal_image');probe.system='fixture system';
    const body=probeBody(protocol,'model',probe);
    expect(JSON.stringify(body)).toContain(probe.media!.dataB64);
    expect(JSON.stringify(body)).toContain('fixture system');expect(body.stream).toBe(true);
    expect(body[protocol==='responses'?'max_output_tokens':'max_tokens']).toBe(probe.parameters!.max_tokens);
  });
});
