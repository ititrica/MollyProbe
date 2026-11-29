import type { Probe, Run, FingerprintSummary } from '../../shared/types';
import type { AigSummary } from '../../shared/aig';
import { lmScore,lmVersion } from '../lm-bank';
import { referenceFor } from '../../shared/lm-identity';
import { resolveIdentity } from './identity';
import { rankPamela } from './pamela';
import { summarizeSignature } from './signature';
import { engineVersion } from '../engine-plan';
import { emptyResult } from './audit';
export function scoreAig(job:Run & {probes:Probe[]}):FingerprintSummary {
  const probes=job.probes.filter(p=>p.checker==='fingerprint');
  const byId=new Map(job.results.map(r=>[r.probeId,r]));
  const complete=job.results.length===job.probes.length;
  if(!complete)return {verdict:'insufficient',model:null,claimed_model:referenceFor(job.model)??null,matches:{},thresholds:{},reasons:['检测尚未完成'],valid_samples:probes.filter(p=>byId.get(p.id)?.status==='observed').length,planned_samples:3,partial_samples:true,quality_status:'insufficient',scoring_version:engineVersion};
  const fp=lmScore({...job,tier:'high',claimedModel:referenceFor(job.model),suiteVersion:lmVersion('high'),probes,results:probes.map(p=>byId.get(p.id)??emptyResult(p))});
  const pamela=rankPamela(job.probes,job.results,job.model),top=pamela.ranked[0];
  const identity=resolveIdentity(fp,pamela),identityStatus=identity.status;
  const intelligenceProbes=job.probes.filter(p=>p.checker==='gsm8k'),answers=intelligenceProbes.flatMap(p=>byId.get(p.id)?[byId.get(p.id)!]:[]);
  const graded=answers.filter(r=>r.status==='passed'||r.status==='failed'),passed=graded.filter(r=>r.passed).length;
  const score=graded.length===intelligenceProbes.length&&graded.length?100*passed/graded.length:null;
  const intelligence:AigSummary['intelligence']={benchmark:'GSM8K · test[0:20] · zero-shot',passed,total:intelligenceProbes.length,graded:graded.length,score,status:score===null?'insufficient':score>=80?'pass':'fail'};
  const audits=job.results.filter(r=>r.probeId.startsWith('aig:'));
  job.aig={version:engineVersion,identityStatus,identityPolicy:identity.policy,pamela,intelligence,audit:{risk:Math.min(100,audits.reduce((n,r)=>n+(r.audit?.risk??0),0)),checks:audits.flatMap(r=>r.audit?.checks??[])},signature:summarizeSignature(job.results)};
  job.quality={passed,total:graded.length};
  const reasons=[...fp.reasons,'随机数身份检测共用三组数组；未追加单数字重复采样。'];
  if(top)reasons.push(`多语言分布首位候选 ${top.model}，平均散度 ${top.divergence.toFixed(4)}；相对排名不等于身份认证。`);
  reasons.push(...identity.reasons);
  return {...fp,verdict:identityStatus==='match'||identityStatus==='mismatch'?identityStatus:'insufficient',model:fp.model??top?.model??null,reasons,scoring_version:engineVersion};
}
