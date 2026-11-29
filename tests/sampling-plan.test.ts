import { afterEach,describe,expect,it,vi } from 'vitest';
vi.mock('../server/vendor/lm-detector/shared_detector.bin',async()=>({default:await (await import('node:fs/promises')).readFile(new URL('../server/vendor/lm-detector/shared_detector.bin',import.meta.url))}));
import { enginePlan } from '../server/engine-plan';
import { nextSampleBatch,runSampleWindow } from '../server/sampling-plan';
import { emptyResult } from '../server/aig/audit';
describe('dependency-aware concurrency',()=>{
 it('waits for signature collection before replay, even when collection fails',()=>{
  const probes=enginePlan('full').filter(p=>['harvest','replay'].includes(p.benchmarkId??''));
  const run={mode:'full' as const,probes,results:[] as ReturnType<typeof emptyResult>[]};
  expect(nextSampleBatch(run)).toEqual([0]);run.results=[{...emptyResult(probes[0]),status:'error'}];expect(nextSampleBatch(run)).toEqual([1]);
 });
 it('selects at most five unfinished probes by identity, preserving holes',()=>{
  const probes=enginePlan('advanced'),results=[emptyResult(probes[1]),emptyResult(probes[4])];
  expect(nextSampleBatch({mode:'advanced',probes,results})).toEqual([0,2,3,5,6]);
  expect(nextSampleBatch({mode:'advanced',parallel:false,probes,results})).toEqual([0]);
  expect(nextSampleBatch({mode:'quick',probes,results})).toEqual([0,2,3]);
 });
});
afterEach(()=>vi.useRealTimers());
describe('continuously refilled request window',()=>{
 const makeJob=()=>({mode:'advanced' as const,probes:enginePlan('advanced').slice(0,12),results:[] as ReturnType<typeof emptyResult>[]});
 it('fills a released slot while the slow first request remains in flight',async()=>{
  vi.useFakeTimers();vi.setSystemTime(0);const job=makeJob(),starts=new Map<number,number>();let active=0,peak=0;
  const work=runSampleWindow(job,async i=>{starts.set(i,Date.now());peak=Math.max(peak,++active);await new Promise(r=>setTimeout(r,i===0?1000:100));active--;job.results.push(emptyResult(job.probes[i]));},new AbortController().signal);
  await vi.advanceTimersByTimeAsync(101);expect(starts.get(5)).toBe(100);expect(job.results.some(r=>r.probeId===job.probes[0].id)).toBe(false);
  await vi.runAllTimersAsync();await work;expect(peak).toBe(5);expect(starts.size).toBe(12);expect(new Set(job.results.map(r=>r.probeId)).size).toBe(12);
 });
 it('honors serial execution and dependent requests',async()=>{
  vi.useFakeTimers();vi.setSystemTime(0);const job={...makeJob(),parallel:false};job.probes[1].dependsOn=[job.probes[0].id];let active=0,peak=0;
  const work=runSampleWindow(job,async i=>{peak=Math.max(peak,++active);for(const id of job.probes[i].dependsOn??[])expect(job.results.some(r=>r.probeId===id)).toBe(true);await new Promise(r=>setTimeout(r,50));active--;job.results.push(emptyResult(job.probes[i]));},new AbortController().signal);
  await vi.runAllTimersAsync();await work;expect(peak).toBe(1);expect(job.results).toHaveLength(12);
 });
 it('stops admitting requests when paused, but drains already-started work',async()=>{
  vi.useFakeTimers();vi.setSystemTime(0);const job=makeJob(),controller=new AbortController();const starts:number[]=[];
  const work=runSampleWindow(job,async i=>{starts.push(i);await new Promise(r=>setTimeout(r,100));job.results.push(emptyResult(job.probes[i]));},controller.signal);
  await vi.advanceTimersByTimeAsync(20);controller.abort();await vi.runAllTimersAsync();await work;expect(starts).toEqual([0,1,2,3,4]);
 });
 it('bounds admissions per alarm and resumes only unsettled work next window',async()=>{
  vi.useFakeTimers();vi.setSystemTime(0);const job=makeJob(),starts:number[]=[];
  const sample=async(i:number)=>{starts.push(i);await new Promise(r=>setTimeout(r,100));job.results.push(emptyResult(job.probes[i]));};
  const first=runSampleWindow(job,sample,new AbortController().signal,{windowMs:150});await vi.runAllTimersAsync();await first;expect(starts).toHaveLength(10);
  const next=runSampleWindow(job,sample,new AbortController().signal,{windowMs:150});await vi.runAllTimersAsync();await next;expect(starts).toEqual(Array.from({length:12},(_,i)=>i));
 });
});
