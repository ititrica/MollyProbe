import { describe,it,expect,vi } from 'vitest';
vi.mock('../server/vendor/lm-detector/shared_detector.bin',async()=>({default:await (await import('node:fs/promises')).readFile(new URL('../server/vendor/lm-detector/shared_detector.bin',import.meta.url))}));
import { enginePlan,engineCounts,engineVersion,enginePackage } from '../server/engine-plan';
import { newJob,scoreJob } from '../server/jobs';
import { lmPlan } from '../server/lm-bank';
import questions from '../server/vendor/gsm8k/questions.json';
import prompts from '../server/vendor/tencent-api-checker/pamela/config/prompts.json';
import { modeStages } from '../shared/detection-plan';
import { restoreJobMode } from '../shared/jobs';
import { stageProgress } from '../src/lib/full-check-progress';
import { recoverEngineCompletion } from '../server/engine-completion';
const job=(mode:'quick'|'advanced'|'full')=>newJob({id:'fixture',model:'gpt-6.1-sol',mode,baseUrl:'https://example.com/v1',apiKey:'fixture'});
describe('Tencent replacement plans',()=>{
 it('keeps quick exactly three original array probes and never appends single-number sampling',()=>{
  const run=job('quick');expect(run.probes).toHaveLength(3);expect(run.probes.map(p=>p.checker)).toEqual(lmPlan('high').map(p=>p.checker));
  for(const mode of ['advanced','full'] as const){const p=enginePlan(mode);expect(p.filter(p=>p.checker==='fingerprint')).toHaveLength(3);expect(p.some(p=>/engine:|v3h:|canary:|bazaar:|llmmap/.test(p.id))).toBe(false);}
 });
 it.each([
  {mode:'advanced' as const,repetitions:2,distributionCount:80,total:105},
  {mode:'full' as const,repetitions:4,distributionCount:160,total:198},
 ])('$mode uses its sampling budget across all original PAMELA cells and twenty unmodified math questions',({mode,repetitions,distributionCount,total})=>{
  const run=job(mode);expect(run).toMatchObject({total:engineCounts[mode],parallel:true,packageId:enginePackage});
  expect(run.total).toBe(total);
  expect([...new Set(run.probes.map(p=>p.stage))]).toEqual(modeStages[mode]);
  const distributions=run.probes.filter(p=>p.id.startsWith('pamela:'));expect(distributions).toHaveLength(distributionCount);
  const tasks=prompts.tasks.filter(t=>t.paper===1);expect(tasks).toHaveLength(10);expect(prompts.languages).toHaveLength(4);
  for(const task of tasks)for(const lang of prompts.languages){
   const language=lang as keyof typeof prompts.system_prompts;
   const cell=distributions.filter(p=>p.benchmarkId===task.id&&p.parameters?.lang===lang);
   expect(cell).toHaveLength(repetitions);
   expect(cell.map(p=>p.id)).toEqual(Array.from({length:repetitions},(_,i)=>`pamela:${task.id}:${lang}:${i+1}`));
   for(const p of cell)expect(p).toMatchObject({system:prompts.system_prompts[language],prompt:task.prompts[language],parameters:{temperature:1,max_tokens:16,stream:true,disable_reasoning:true,lang}});
  }
  const math=run.probes.filter(p=>p.checker==='gsm8k');expect(math).toHaveLength(20);
  expect(math.map(p=>p.prompt)).toEqual(questions.map(q=>q.question));
  expect(math.map(p=>p.expected)).toEqual(questions.map(q=>q.answer.split('####').at(-1)!.trim()));
  expect(new Set(run.probes.map(p=>p.id)).size).toBe(run.total);
 });
 it('full includes all eight public audit probes and seven conditional signature requests',()=>{
  const p=enginePlan('full');expect(p.filter(p=>p.id.startsWith('aig:')).map(p=>p.benchmarkId).sort()).toEqual(['context_canary','echo_rewrite','glitch_fingerprint','identity','liveness','models','stream_integrity','token_delta']);
  expect(p.filter(p=>p.stage==='signature')).toHaveLength(7);
  expect(p.find(p=>p.benchmarkId==='replay')!.dependsOn).toEqual(['aig-signature:harvest']);
 });
 it('version-tags new plans while preserving old full report identities',()=>{
  for(const version of [engineVersion,'llmprobe-fdd5300b-v4-full','lm@old+bazaar-full-fdd5300b-v1']){const run={mode:'full' as const,suiteVersion:version};restoreJobMode(run);expect(run.mode).toBe('full');}
 });
 it('does not calculate core passes or auto-pass unstarted modes',()=>{const run=job('advanced');scoreJob(run);expect(run.assessment).toMatchObject({intelligence:'insufficient',overall:'insufficient'});});
 it.each([{mode:'advanced' as const,count:80},{mode:'full' as const,count:160}])('$mode category progress uses its own budget and counts settled requests, not tokens or retry attempts',({mode,count})=>{
  const run=job(mode);run.queueState='running';const items=run.sampling!.filter(s=>s.stage==='distribution');items[0].state='done';items[1].state='retrying';items[1].attempt=3;items[1].received=999;
  expect(stageProgress('distribution',run)).toEqual({status:'running',progress:1/count});
  for(const item of items)item.state='done';
  expect(stageProgress('distribution',run)).toEqual({status:'done',progress:1});
 });
 it('only recovers explicit terminal truncation/refusal, never a broken stream',()=>{
  expect(recoverEngineCompletion({completionDetails:{text:'partial',terminal:true,finish:'length'}},'openai')?.truncated).toBe(true);
  expect(recoverEngineCompletion({completionDetails:{text:'partial',terminal:false,finish:'length'}},'openai')).toBeNull();
 });
});
