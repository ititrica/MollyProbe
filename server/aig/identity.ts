import type { FingerprintSummary } from '../../shared/types';
import type { AigSummary } from '../../shared/aig';
import { recognitionResult } from '../../shared/jobs';
import { referenceFor } from '../../shared/lm-identity';

// MollyProbe aggregation policy, not a new upstream classifier/calibration.
export const identityPolicy={version:'dominant-array-v2',minimumConfidence:.9,minimumLead:.2} as const;
export const modelKey=(id:string)=>referenceFor(id)??id.split('/').at(-1)!.toLowerCase().replace(/[-_.]/g,'');

export function resolveIdentity(fp:FingerprintSummary,pamela:AigSummary['pamela']) {
  let status=recognitionResult(fp.verdict,fp.model,fp.valid_samples);
  const reasons:string[]=[];
  const scores=Object.entries(fp.matches).filter(([,n])=>Number.isFinite(n)&&n>=0&&n<=1).sort((a,b)=>b[1]-a[1]);
  const first=scores[0],second=scores[1];
  const confidence=first?.[1]??0,lead=confidence-(second?.[1]??0);
  const dominant=fp.valid_samples===3&&!fp.partial_samples&&!!first&&!!fp.model&&!!fp.claimed_model
    &&modelKey(first[0])===modelKey(fp.model)&&confidence>=identityPolicy.minimumConfidence&&lead>=identityPolicy.minimumLead;
  if(dominant) {
    status=modelKey(first[0])===modelKey(fp.claimed_model!)?'match':'mismatch';
    reasons.push(`数组首位匹配度 ${(confidence*100).toFixed(1)}%，领先其他单一候选 ${(lead*100).toFixed(1)} 个百分点。`);
  } else {
    const top=pamela.ranked[0];
    // Relative candidates from a library that lacks the claimed model cannot
    // contradict its identity. Missing coverage is not negative evidence.
    if(pamela.claimedCovered&&pamela.cells===pamela.plannedCells&&top&&fp.model&&modelKey(top.model)!==modelKey(fp.model)) {
      if(status==='match'||status==='mismatch'&&fp.claimed_model&&modelKey(top.model)===modelKey(fp.claimed_model))status='suspected';
    }
    // Close candidates stay uncertain even when the array argmax matches.
    if(status==='match'&&(!first||modelKey(first[0])!==modelKey(fp.claimed_model??'')||lead<identityPolicy.minimumLead))status='suspected';
    if(status==='insufficient'&&top&&pamela.cells===pamela.plannedCells)status='suspected';
  }
  if(pamela.claimedCovered===false)reasons.push('多语言参考库未收录所选模型，不以其相对候选否定数组身份结果。');
  if(status==='suspected')reasons.push('候选接近或可比指纹存在分歧，保留疑似。');
  return {status,reasons,policy:{...identityPolicy,confidence,lead,dominant}};
}
