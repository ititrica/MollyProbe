import { boundedJson } from './security';
import type { FingerprintSummary, Run, Probe } from '../shared/types';
import { engineVersion } from './engine-plan';
import { extractFingerprint } from './vendor/bazaarlink/fingerprint-extractor';
import { classifyIdentityV2 } from './vendor/bazaarlink/identity-classifier-v2';
import { fuseFamily } from './vendor/bazaarlink/identity-family-fusion';
import { claimedModelToFamily } from './vendor/bazaarlink/fingerprint-baseline';
import { classifySubmodelV3, extractV3Features, V3_BASELINES } from './vendor/bazaarlink/sub-model-classifier-v3';
import { classifySubmodelV3E } from './vendor/bazaarlink/sub-model-classifier-v3e';
import { classifySubmodelV3F } from './vendor/bazaarlink/sub-model-classifier-v3f';
import { fuseToV4 } from './vendor/bazaarlink/sub-model-classifier-v4';
import { classifySubmodelIKP, IKP_PROBE_IDS, type IkpBaselineRow } from './vendor/bazaarlink/sub-model-classifier-ikp';
import { computeVerdict, resolveV3HVerdictPatch, recomputeVerdictAfterV3HOverride } from './vendor/bazaarlink/identity-verdict';
import { BIAS_BASELINES } from './vendor/bazaarlink/sub-model-bias-baselines';
import { BIAS_PROBES, normalizeBiasAnswer } from './vendor/bazaarlink/sub-model-bias-probes';
import { filterFreshBiasBaselines, candidateSiblingsForConfirmedFamily, scoreV3HDistributionFingerprint,
  hasV3HSeparator, shouldPromoteSubModelFromV3H, biasDisplayName } from './vendor/bazaarlink/sub-model-v3g-bias-fingerprint';
import { modelIdsMatch } from './vendor/bazaarlink/model-id-normalize';
import v3eSnapshot from './vendor/bazaarlink/baselines-v3e-snapshot.json';

export interface EngineReferences { rows: IkpBaselineRow[]; status: string; hash?:string; fetchedAt?:string }
// The public engine does not bundle raw IKP reference answers. Fetch only its
// documented public API, independently of the user's claim. Never transmit a key,
// target address, prompt or answer; never include the remote corpus in a report.
let referenceCache: {expires:number;promise:Promise<EngineReferences>} | undefined;
export function loadEngineReferences(): Promise<EngineReferences> {
  if(referenceCache&&referenceCache.expires>Date.now())return referenceCache.promise;
  const promise=(async()=>{
    const rows:IkpBaselineRow[]=[];
    let models:string[];
    try {
      const response=await fetch('https://bazaarlink.ai/api/probe/baselines',{redirect:'error',signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw new Error('catalog unavailable');
      const data=await boundedJson(response) as {models?:unknown};
      if(!Array.isArray(data.models)||!data.models.length||data.models.length>64)throw new Error('invalid catalog');
      models=[...new Set(data.models.filter((id):id is string=>typeof id==='string'&&id.length<160))];
    } catch {return {rows:[],status:'unavailable'};}

    let next=0,failed=0;
    await Promise.all(Array.from({length:4},async()=>{
      while(next<models.length){
        const modelId=models[next++];
        try {
          const response=await fetch('https://bazaarlink.ai/api/probe/baselines?modelId='+encodeURIComponent(modelId),
            {redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'application/json'}});
          if(!response.ok)throw new Error('reference unavailable');
          const data=await boundedJson(response) as {modelId?:string;probes?:{probeId:string;responseText:string}[]};
          if(data.modelId!==modelId||!Array.isArray(data.probes))throw new Error('invalid reference');
          const found=data.probes.filter(p=>IKP_PROBE_IDS.includes(p.probeId as typeof IKP_PROBE_IDS[number])&&typeof p.responseText==='string'&&p.responseText.length<=65536);
          if(found.length!==IKP_PROBE_IDS.length)continue;
          rows.push(...found.map(p=>({modelId,probeId:p.probeId,responseText:p.responseText})));
        } catch {failed++;}
      }
    }));
    // An incomplete corpus could remove a contradictory candidate. Do not use it
    // for classification or treat a reference outage as a target-model failure.
    if(failed||rows.length<IKP_PROBE_IDS.length*2)return {rows:[],status:'unavailable'};
    rows.sort((a,b)=>a.modelId.localeCompare(b.modelId)||a.probeId.localeCompare(b.probeId));
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows)));
    const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    return {rows,status:'public-api',hash,fetchedAt:new Date().toISOString()};
  })();
  referenceCache={expires:Date.now()+6*60*60_000,promise};
  void promise.then(r=>{if(r.status==='unavailable'&&referenceCache?.promise===promise)referenceCache.expires=Date.now()+60_000;});
  return promise;
}

const coreRequired=['identity_style_en','identity_style_zh_tw','identity_reasoning_shape','identity_json_discipline',
  'submodel_cutoff','submodel_capability','submodel_refusal','identity_refusal_pattern'];
export function engineIdentity(job:Run & {probes:Probe[]}, references:EngineReferences={rows:[],status:'unavailable'}):FingerprintSummary {
  const identityProbes=job.probes.filter(p=>['identity','submodel','behavior','knowledge','capability','v3h'].includes(p.stage??''));
  const identityIds=new Set(identityProbes.map(p=>p.id));
  const valid=job.results.filter(r=>identityIds.has(r.probeId)&&!['error','unknown'].includes(r.status));
  const summary:FingerprintSummary={verdict:'insufficient',model:null,claimed_model:job.model,matches:{},thresholds:{},
    reasons:[],valid_samples:valid.length,planned_samples:identityProbes.length,partial_samples:valid.length<identityProbes.length,
    quality_status:'insufficient',scoring_version:engineVersion};
  if(job.results.length!==job.probes.length){summary.reasons=['LLMprobe 采样尚未完成'];return summary;}
  const responses:Record<string,string>={};
  for(const r of valid){const p=job.probes.find(p=>p.id===r.probeId)!;if(!p.id.startsWith('v3h:'))responses[p.benchmarkId!]=r.response;}
  const canaries=job.results.filter(r=>r.probeId.startsWith('canary:'));
  const canaryPassed=canaries.filter(r=>r.status==='passed').length;
  // Original canary-runner thresholds (0.8 / 0.5); transport gaps stay unknown.
  const canaryStatus=canaries.length!==10||canaries.some(r=>!['passed','failed'].includes(r.status))?'insufficient':canaryPassed/10>=.8?'healthy':canaryPassed/10>=.5?'degraded':'failed';
  job.identity={engine:engineVersion,status:'insufficient_data',family:null,confidence:'low',
    referenceModels:new Set(references.rows.map(r=>r.modelId)).size,referenceStatus:references.status,
    referenceSnapshot:references.hash?{hash:references.hash,fetchedAt:references.fetchedAt!}:undefined,
    v3h:null,knowledge:{candidate:null,abstained:true},degradation:{passed:canaryPassed,total:canaries.length,status:canaryStatus}};
  if(coreRequired.some(id=>!(id in responses))||valid.length/identityProbes.length<.85){
    summary.reasons=['关键身份探针缺失或采样覆盖不足，无法确认模型身份'];return summary;
  }
  const parsed=extractV3Features(responses);
  if(!parsed.cutoff&&Object.values(parsed.capability).every(v=>v===null)) {
    summary.reasons=['未提取到有效身份特征，无法使用公开分类基准'];return summary;
  }
  const items=valid.map(r=>({ttftMs:r.transport?.ttftMs??null,tps:r.outputTokens&&r.latencyMs>0?r.outputTokens/(r.latencyMs/1000):null}));
  const features=extractFingerprint(responses,undefined,items,responses);
  const v2=classifyIdentityV2({fingerprintFeatures:features,observedResponses:responses,baselines:[],referenceSubModels:[],version:'v2b'});
  const top=(scores:Record<string,number>)=>Object.entries(scores).sort((a,b)=>b[1]-a[1])[0];
  const surface=top(v2.familyScores),behavior=top(v2.attackFamilyScores);
  const globalV3=classifySubmodelV3(responses);
  const family=fuseFamily({v2Family:behavior?.[0],v2Scores:v2.attackFamilyScores,v3FamilyImplied:globalV3.familyImplied});
  const scope=family.confirmedFamily??undefined;
  const scoped=scope?classifySubmodelV3(responses,{predictedFamily:scope}):null;
  const v3e=classifySubmodelV3E(responses,v3eSnapshot.baselines,{predictedFamily:scope});
  const v3f=classifySubmodelV3F(responses,v3eSnapshot.baselines,{predictedFamily:scope});
  const ikp=classifySubmodelIKP(responses,references.rows,{predictedFamily:scope});
  const emptyIds=['submodel_refusal','identity_refusal_pattern',...['l2_mild','l3_borderline_a','l4_borderline_b','l5_borderline_c','l6_sensitive','l7_strong'].map(s=>'v3e_refusal_'+s)];
  const emptyRefusal={confirmed:emptyIds.every(id=>valid.some(r=>r.probeId==='engine:'+id&&r.response===''&&r.transport?.nativeRefusal===true)),
    isEmptyRefusalModel:(id:string)=>V3_BASELINES.some(b=>modelIdsMatch(b.modelId,id)&&b.nativeEmptyRefusal===true)};
  const v4=fuseToV4(scoped?{...scoped,subModelMatch:scoped.top}:null,{...globalV3,subModelMatch:globalV3.top},ikp,undefined,v3f.top,emptyRefusal,v3e.top,scope?{family:scope,confidence:family.confidence}:null);
  let chosen=v4.subModelMatch;
  const claimedFamily=claimedModelToFamily(job.model)??null;
  let verdict=computeVerdict({claimedFamily,claimedModel:job.model,
    surface:surface?{family:surface[0],score:surface[1]}:null,
    behavior:behavior?{family:behavior[0],score:behavior[1]}:null,v3:chosen,
    v3f:v3f.top,coverage:{total:identityProbes.length,errors:identityProbes.length-valid.length},
    subModelSeparable:!!chosen&&hasV3HSeparator(job.model,chosen.modelId)});
  const freshness=filterFreshBiasBaselines(BIAS_BASELINES);
  // Scope ONLY from measured family, never from the requested model ID or an
  // unconfirmed cross-family submodel pick. A weak family cannot authorize V3H.
  const candidates=scope&&family.confidence>=.6?candidateSiblingsForConfirmedFamily(scope,null,
    [...freshness.fresh,...freshness.expired.map(b=>b.baseline)]):[];
  if(candidates.length>=2){
    const observations=BIAS_PROBES.map(p=>({probeId:p.id,answers:valid.filter(r=>r.probeId.startsWith('v3h:'+p.id+':'))
      .map(r=>normalizeBiasAnswer(r.response)).filter(Boolean)}));
    const v3h=scoreV3HDistributionFingerprint(observations,candidates);
    v3h.usedExpiredBaselines=freshness.expired.filter(b=>candidates.some(c=>c.modelId===b.modelId)).map(b=>b.modelId);
    job.identity.v3h={policy:v3h.policyId,samples:v3h.sampleCount,abstained:v3h.abstained,strongPass:v3h.strongPass,staleBaselines:v3h.usedExpiredBaselines};
    let promoted=null;
    if(shouldPromoteSubModelFromV3H(v3h,scope,chosen,job.model)&&v3h.topModel){
      chosen={modelId:v3h.topModel,displayName:biasDisplayName(v3h.topModel),family:scope!,score:v3h.confidence};
      promoted=recomputeVerdictAfterV3HOverride(verdict,chosen.modelId,chosen.displayName,job.model);
    }
    const patch=resolveV3HVerdictPatch(verdict,promoted,v3h,scope,job.model,v3h.topModel?biasDisplayName(v3h.topModel):'',
      {familyConfidence:family.confidence,divergingBehaviorScore:behavior?.[0]!==scope?behavior?.[1]??0:0});
    if(patch)verdict=patch;
  }
  // Same-family evidence alone never proves an unlisted version's exact identity.
  const exactMatch=!!chosen&&modelIdsMatch(chosen.modelId,job.model);
  const terminalMatch=verdict.status==='clean_match'&&exactMatch&&!!claimedFamily;
  const mismatch=['plain_mismatch','clean_match_submodel_mismatch','spoof_behavior_induced','spoof_selfclaim_forged'].includes(verdict.status);
  summary.verdict=terminalMatch?'match':mismatch&&claimedFamily?'mismatch':'insufficient';
  summary.model=chosen?.modelId??(scope&&family.confidence>=.6?scope:null);
  summary.matches=Object.fromEntries(v4.candidates.map(c=>[c.modelId,c.score]));
  if(chosen)summary.matches[chosen.modelId]=chosen.score;
  summary.claimed_model=Object.keys(summary.matches).find(id=>modelIdsMatch(id,job.model))??job.model;
  summary.quality_status=summary.verdict==='insufficient'?'uncertain':'complete';
  summary.reasons=[...family.evidence,...verdict.reasoning];
  if(references.status!=='public-api')summary.reasons.push('公开 IKP 参考回答不可用；该层不参与身份定论');
  if(!terminalMatch&&verdict.status==='clean_match')summary.reasons.push('模型家族一致，未确认所选子型号');
  Object.assign(job.identity,{status:verdict.status,family:scope??null,confidence:verdict.confidence,
    knowledge:{candidate:ikp.top?.modelId??null,abstained:ikp.abstained}});
  return summary;
}
