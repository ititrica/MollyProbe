import { describe,it,expect } from 'vitest';
import { assessDetection, combineCoreResults } from '../shared/assessment';
import type { Run } from '../shared/types';
import type { HistoryResult } from '../shared/jobs';

function evidence(identity:HistoryResult,passed:number|null):Pick<Run,'fingerprint'|'identity'> {
  return {fingerprint:{verdict:identity==='suspected'?'insufficient':identity,model:identity==='insufficient'?null:'candidate',valid_samples:identity==='insufficient'?0:120},
    identity:{degradation:{passed:passed??0,total:10,status:passed===null?'insufficient':passed>=8?'healthy':passed>=5?'degraded':'failed'}}} as Pick<Run,'fingerprint'|'identity'>;
}
describe('two independent core verdicts',()=>{
  it('preserves the original 80% intelligence threshold and fails a matching identity at 70%',()=>{
    expect(assessDetection(evidence('match',8))).toMatchObject({identity:'match',intelligence:'pass',intelligenceScore:80,overall:'match'});
    expect(assessDetection(evidence('match',7))).toMatchObject({identity:'match',intelligence:'fail',intelligenceScore:70,overall:'mismatch'});
  });
  it('gives either confirmed failure veto priority over a pass or missing evidence',()=>{
    expect(assessDetection(evidence('mismatch',10)).overall).toBe('mismatch');
    expect(assessDetection(evidence('mismatch',null)).overall).toBe('mismatch');
    expect(assessDetection(evidence('insufficient',4)).overall).toBe('mismatch');
    expect(combineCoreResults('suspected','fail')).toBe('mismatch');
  });
  it('never upgrades suspicion or missing evidence to a pass',()=>{
    expect(assessDetection(evidence('suspected',10)).overall).toBe('suspected');
    expect(assessDetection(evidence('match',null))).toMatchObject({overall:'insufficient',intelligenceScore:null});
    expect(assessDetection(evidence('insufficient',10)).overall).toBe('insufficient');
    expect(assessDetection({})).toMatchObject({identity:'insufficient',intelligence:'insufficient',overall:'insufficient'});
  });
  it('does not turn partial or invalid intelligence counts into a graded result',()=>{
    for(const invalid of [{passed:8,total:9,status:'healthy'},{passed:11,total:10,status:'healthy'},{passed:NaN,total:10,status:'healthy'},{passed:10,total:10,status:'insufficient'}]){
      const run=evidence('match',10);run.identity!.degradation=invalid as NonNullable<Run['identity']>['degradation'];
      expect(assessDetection(run)).toMatchObject({intelligence:'insufficient',intelligenceScore:null,overall:'insufficient'});
    }
  });
});
