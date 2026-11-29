import { describe,it,expect } from 'vitest';
import { assessDetection, combineCoreResults } from '../shared/assessment';
import type { Run } from '../shared/types';
import type { HistoryResult } from '../shared/jobs';

function evidence(identity:HistoryResult,passed:number|null):Pick<Run,'fingerprint'|'aig'> {
  return {fingerprint:{verdict:identity==='suspected'?'insufficient':identity,model:identity==='insufficient'?null:'candidate',valid_samples:identity==='insufficient'?0:120},
    aig:{identityStatus:identity,intelligence:{passed:(passed??0)*2,total:20,graded:20,status:passed===null?'insufficient':passed>=8?'pass':'fail'}}} as Pick<Run,'fingerprint'|'aig'>;
}
describe('two independent core verdicts',()=>{
  it('uses the site 80% GSM8K threshold and fails a matching identity at 70%',()=>{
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
    for(const invalid of [{passed:16,total:19,graded:19,status:'pass'},{passed:21,total:20,graded:20,status:'pass'},{passed:NaN,total:20,graded:20,status:'pass'},{passed:20,total:20,graded:20,status:'insufficient'}]){
      const run=evidence('match',10);run.aig!.intelligence=invalid as NonNullable<Run['aig']>['intelligence'];
      expect(assessDetection(run)).toMatchObject({intelligence:'insufficient',intelligenceScore:null,overall:'insufficient'});
    }
  });
});
