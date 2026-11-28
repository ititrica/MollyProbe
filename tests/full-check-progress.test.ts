import { describe, expect, it } from 'vitest';
import { fullCheckProgress } from '../src/lib/full-check-progress';
import type { RunProgress, SampleProgress } from '../shared/types';

const sample=(state:SampleProgress['state'],attempt=1):SampleProgress=>({name:'check',state,attempt,received:100});
function run(extra:SampleProgress[], queueState:RunProgress['queueState']='running'):RunProgress {
  return {model:'example',total:11,completed:3,completedAt:null,queueState,
    sampling:[sample('done'),sample('done'),sample('done'),...extra,...Array.from({length:8-extra.length},()=>sample('pending',0))]};
}
describe('comprehensive check progress',()=>{
  it('keeps quick mode skipped and full mode waiting before submission',()=>{
    expect(fullCheckProgress('quick',run([sample('done')]))).toEqual({status:'skipped'});
    expect(fullCheckProgress('full')).toEqual({status:'pending'});
    expect(fullCheckProgress('full',undefined,true)).toEqual({status:'running',progress:0});
  });
  it('excludes all three fingerprint samples and counts only finished extra checks',()=>{
    expect(fullCheckProgress('full',run([]))).toEqual({status:'running',progress:0});
    expect(fullCheckProgress('full',run([sample('done'),sample('done'),sample('receiving')]))).toEqual({status:'running',progress:.25});
  });
  it('does not count streamed bytes or retries as completed requests',()=>{
    for(const state of ['requesting','receiving','retrying'] as const){
      const running=run([sample('done'),sample(state,3)]);
      running.sampling![4].received=99999;
      expect(fullCheckProgress('full',running).progress).toBe(.125);
    }
  });
  it('distinguishes completed checks with errors from an all-successful run at 100 percent',()=>{
    const extras=Array.from({length:8},()=>sample('done'));
    expect(fullCheckProgress('full',run(extras,'completed'))).toEqual({status:'done',progress:1});
    extras[1]=sample('error',3);
    expect(fullCheckProgress('full',run(extras,'completed'))).toEqual({status:'failed',progress:1});
  });
  it('preserves partial progress on cancellation and failure without counting stopped checks',()=>{
    const extras=[sample('done'),sample('error',3),sample('stopped')];
    expect(fullCheckProgress('full',run(extras,'cancelled'))).toEqual({status:'cancelled',progress:.25});
    expect(fullCheckProgress('full',run(extras,'failed'))).toEqual({status:'failed',progress:.25});
  });
  it('uses the actual total and completed count for old reports without per-sample snapshots',()=>{
    expect(fullCheckProgress('full',{model:'old',total:7,completed:5,completedAt:null,queueState:'running'})).toEqual({status:'running',progress:.5});
    expect(fullCheckProgress('full',{model:'old',total:11,completed:2,completedAt:null,queueState:'running'}).progress).toBe(0);
  });
});
