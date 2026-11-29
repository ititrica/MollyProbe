import { describe,it,expect } from 'vitest';
import { normalizePamela,jsd,rankPamela } from '../server/aig/pamela';
import { glitchEvidence, evaluateGsm, emptyResult, evaluateAudit } from '../server/aig/audit';
import { parseSignature,signatureStructure } from '../server/aig/signature';
import { StreamEvidence } from '../server/aig/stream';
import golden from './fixtures/aig-python-golden.json';
import type { Probe } from '../shared/types';
describe('parity with pinned Tencent Python source',()=>{
 it.each(golden.normalize.map((g,i)=>[i,g] as const))('normalization vector %s',(_,g)=>expect(normalizePamela(g.input.task_id,g.input.lang,g.input.raw)).toEqual(g.expected));
 it.each(golden.glitch.map((g,i)=>[i,g] as const))('glitch vector %s',(_,g)=>expect(glitchEvidence(g.text,g.finish)).toEqual(g.expected));
 it.each(golden.signatures.map((g,i)=>[i,g] as const))('signature vector %s',(_,g)=>{expect(parseSignature(g.value)).toEqual(g.expected);expect(signatureStructure(g.value).passed).toBe(g.passed);});
 it('keeps original Jensen-Shannon base-2 units',()=>{expect(jsd({a:1},{b:1})).toBe(1);expect(jsd({a:1},{a:1})).toBe(0);});
 it('matches the Python top-ten reference ranking, distance and cell counts',()=>{
  const probes:Probe[]=golden.rankingInputs.map((r,i)=>({id:'pamela:'+i,benchmarkId:r.task_id,parameters:{lang:r.lang},name:'fixture',category:'consistency',checker:'aig',description:'',prompt:'',system:'',expected:'',enabled:true,quick:false}));
  const results=probes.map((p,i)=>({...emptyResult(p),status:'observed' as const,response:golden.rankingInputs[i].raw}));
  const actual=rankPamela(probes,results).ranked;
  expect(actual.map(r=>r.model).sort()).toEqual(golden.ranking.map(r=>String(r[0])).sort());
  actual.forEach((r,i)=>{
   const expected=golden.ranking.find(g=>g[0]===r.model)!;
   expect(r.divergence).toBeCloseTo(Number(expected[1]),12);expect(r.cells).toBe(expected[2]);
   // Python set summation and JS insertion order can swap numerical ties (~1e-16).
   expect(r.divergence).toBeCloseTo(Number(golden.ranking[i][1]),12);
  });
 });
});
describe('stream integrity across supported protocols',()=>{
 it.each([['openai','[DONE]'],['responses',JSON.stringify({type:'response.completed'})],['anthropic',JSON.stringify({type:'message_stop'})]] as const)('recognizes %s completion and changing model fields',(protocol,ending)=>{
  const s=new StreamEvidence(protocol),raw='data: '+JSON.stringify({model:'a'})+'\n\ndata: '+JSON.stringify({message:{model:'b'}})+'\n\ndata: '+ending+'\n\n';
  const bytes=new TextEncoder().encode(raw);s.consume(bytes.slice(0,20));s.consume(bytes.slice(20));s.end();expect(s.snapshot()).toMatchObject({completed:true,jsonErrors:0,models:['a','b']});
 });
 it('records malformed and unclosed streams without manufacturing an ending',()=>{const s=new StreamEvidence('openai');s.consume(new TextEncoder().encode('data: {broken}\n\ndata: {"model":"x"}\n\n'));s.end();expect(s.snapshot()).toEqual({completed:false,jsonErrors:1,frames:1,models:['x']});});
});
describe('math grading and evidence limits',()=>{
 const probe={id:'gsm8k:0',name:'math',category:'reasoning',checker:'gsm8k',expected:'18'} as Probe;
 it.each([['#### 18',true],['18 appears in reasoning but #### 9',false],['18',false],['#### 18.0',true]])('grades only the final numeric answer: %s',(text,pass)=>{const r={...emptyResult(probe),status:'observed' as const,response:text};evaluateGsm(probe,r);expect(r.passed).toBe(pass);});
 it('does not turn a transport failure into an incorrect math answer',()=>{const r={...emptyResult(probe),status:'error' as const};evaluateGsm(probe,r);expect(r.status).toBe('error');});
 it('retains missing token usage as unknown and original >200 threshold',()=>{
  const p={...probe,checker:'aig' as const,id:'aig:token_delta',benchmarkId:'token_delta',prompt:'Return only the word: abcdefgh'};
  const r={...emptyResult(p),status:'observed' as const};evaluateAudit(p,r,'model');expect(r.audit!.checks[0].passed).toBeNull();
  r.inputTokens=220;evaluateAudit(p,r,'model');expect(r.audit!.risk).toBe(25);
 });
});
