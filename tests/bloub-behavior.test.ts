import { describe, expect, it } from 'vitest';
import { advanceBloub, bloubOutcome, idleBehavior } from '../src/lib/bloub-behavior';
import type { RunProgress, SampleProgress } from '../shared/types';

const sample=(state:SampleProgress['state'],attempt=1):SampleProgress=>({name:'sample',state,attempt,received:0});
const start=()=>advanceBloub(idleBehavior(),{active:true,samples:[sample('requesting')]},0);

describe('event-driven Bloub reactions',()=>{
  it('keeps the idle face at start, during responses and during long waits',()=>{
    let memory=start();
    expect(memory.expression).toBe('rest');
    for(const [state,now] of [['receiving',300],['done',1500],['done',60000]] as const){
      memory=advanceBloub(memory,{active:true,samples:[sample(state)]},now);
      expect(memory.expression).toBe('rest');
    }
  });
  it('shows confusion briefly for both retry attempts without replaying identical snapshots',()=>{
    let memory=start();
    for(const [attempt,now] of [[2,300],[3,4000]]){
      const input={active:true,samples:[sample('retrying',attempt),sample('done')]};
      memory=advanceBloub(memory,input,now);
      expect(memory.expression).toBe('confused');
      memory=advanceBloub(memory,input,now+2000);
      expect(memory.expression).toBe('confused');
      memory=advanceBloub(memory,{...input,samples:[sample('receiving',attempt),sample('done')]},now+2400);
      expect(memory.expression).toBe('rest');
    }
  });
  it('shows boredom briefly on a sample failure and gives failure priority over a simultaneous retry',()=>{
    const input={active:true,samples:[sample('error',3),sample('retrying',2)]};
    let memory=advanceBloub(start(),input,300);
    expect(memory.expression).toBe('bored');
    memory=advanceBloub(memory,input,2700);
    expect(memory.expression).toBe('rest');
  });
  it('shows confusion once on reconnect and does not retain it after pausing',()=>{
    let memory=advanceBloub(start(),{active:true,reconnecting:true},300);
    expect(memory.expression).toBe('confused');
    memory=advanceBloub(memory,{active:true,reconnecting:true},2700);
    expect(memory.expression).toBe('rest');
    memory=advanceBloub(memory,{active:false,outcome:'cancelled',finishedAt:3000},3000);
    expect(memory.expression).toBe('settled');
    memory=advanceBloub(memory,{active:true},3200);
    expect(memory.expression).toBe('settled');
  });
  it.each(['mismatch','suspected'] as const)('briefly looks skeptical for %s and then settles without replay',outcome=>{
    const input={active:false,outcome,finishedAt:1000};
    let memory=advanceBloub(start(),input,1000);
    expect(memory.expression).toBe('skeptical');
    memory=advanceBloub(memory,input,3800);
    expect(memory.expression).toBe('settled');
    expect(advanceBloub(idleBehavior(),input,60000).expression).toBe('settled');
  });
  it('shows brief boredom on terminal failure, including failures before the first sample',()=>{
    const input={active:false,outcome:'failed' as const,finishedAt:1000};
    const memory=advanceBloub(start(),input,1000);
    expect(memory.expression).toBe('bored');
    expect(advanceBloub(memory,input,3400).expression).toBe('settled');
  });
  it.each(['match','insufficient'] as const)('settles normally for %s instead of inferring suspicion',outcome=>{
    const memory=advanceBloub(start(),{active:false,outcome,finishedAt:1000},1000);
    expect(memory.expression).toBe('settled');
  });
  it('expires transient expressions while hidden and resets on a fresh page',()=>{
    const input={active:true,samples:[sample('retrying',2)]};
    const memory=advanceBloub(start(),input,300);
    expect(advanceBloub(memory,input,60000).expression).toBe('rest');
    expect(advanceBloub(idleBehavior(),{active:false},60000).expression).toBe('rest');
  });
  it('classifies suspected outcomes using the same valid-sample rule as history',()=>{
    const run:RunProgress={model:'example',completed:3,total:3,completedAt:'2026-11-29T00:00:00Z',queueState:'completed',
      fingerprint:{verdict:'insufficient',model:'candidate',claimed_model:'example',valid_samples:1}};
    expect(bloubOutcome(run)).toBe('suspected');
    expect(bloubOutcome({...run,fingerprint:{...run.fingerprint!,valid_samples:0}})).toBe('insufficient');
    expect(bloubOutcome({...run,queueState:'failed'})).toBe('failed');
    expect(bloubOutcome({...run,queueState:'running'})).toBeUndefined();
  });
});
