import { describe,it,expect } from 'vitest';
import type { FingerprintSummary } from '../shared/types';
import type { AigSummary } from '../shared/aig';
import { resolveIdentity } from '../server/aig/identity';
import { rankPamela } from '../server/aig/pamela';
import { combineCoreResults } from '../shared/assessment';
const fingerprint=(overrides:Partial<FingerprintSummary>={}):FingerprintSummary=>({verdict:'match',model:'gpt-6.2-astra',claimed_model:'gpt-6.2-astra',valid_samples:3,planned_samples:3,partial_samples:false,quality_status:'sufficient',scoring_version:'fixture',matches:{'gpt-6.2-astra':.97105527538603,'gpt-6-astra':.01681352058174507,'gpt-6.2-sol':.01153460129457036},thresholds:{},reasons:[],...overrides});
const pamela=(claimedCovered=false):AigSummary['pamela']=>({models:167,cells:40,plannedCells:40,invalid:0,claimedCovered,ranked:[{model:'openai/gpt-5.5',divergence:.4100693387,cells:40}]});
describe('high-confidence identity aggregation',()=>{
 it('accepts 97.1% vs 1.68% despite a different relative PAMELA candidate',()=>{
  for(const covered of [false,true])expect(resolveIdentity(fingerprint(),pamela(covered))).toMatchObject({status:'match',policy:{dominant:true}});
 });
 it('does not treat a missing reference model as contradicting even a non-dominant array match',()=>{
  const fp=fingerprint({matches:{'gpt-6.2-astra':.88,'gpt-6-astra':.12}});
  expect(resolveIdentity(fp,pamela(false)).status).toBe('match');
  expect(resolveIdentity(fp,pamela(true)).status).toBe('suspected');
 });
 it('keeps similar individual candidate scores uncertain',()=>{
  expect(resolveIdentity(fingerprint({matches:{'gpt-6.2-astra':.55,'gpt-6-astra':.45}}),pamela()).status).toBe('suspected');
  expect(resolveIdentity(fingerprint({matches:{'gpt-6.2-astra':.97,'gpt-6-astra':.9}}),pamela()).status).toBe('suspected');
 });
 it('keeps a dominant different model as mismatch',()=>{
  const fp=fingerprint({model:'gpt-6-astra',verdict:'mismatch',matches:{'gpt-6-astra':.97,'gpt-6.2-astra':.02}});
  const p={...pamela(true),ranked:[{model:'gpt-6.2-astra',divergence:.1,cells:40}]};
  expect(resolveIdentity(fp,p).status).toBe('mismatch');
 });
 it('cannot certify missing/partial samples or an unrecognized claimed model',()=>{
  for(const overrides of [{valid_samples:2,verdict:'insufficient' as const},{partial_samples:true,verdict:'insufficient' as const},{claimed_model:null,verdict:'insufficient' as const}]){
   expect(resolveIdentity(fingerprint(overrides),pamela()).status).not.toBe('match');
   expect(resolveIdentity(fingerprint(overrides),pamela()).policy.dominant).toBe(false);
  }
 });
 it('does not weaken the independent intelligence veto',()=>{
  const identity=resolveIdentity(fingerprint(),pamela()).status;
  expect(combineCoreResults(identity,'fail')).toBe('mismatch');expect(combineCoreResults(identity,'insufficient')).toBe('insufficient');
 });
 it('detects coverage against the entire reference library, not only the displayed top ten',()=>{
  expect(rankPamela([],[],'gpt-6.2-astra').claimedCovered).toBe(false);
  expect(rankPamela([],[],'openai/gpt-5.5').claimedCovered).toBe(true);
 });
});
