import type { Probe } from '../shared/types';
import type { DetectionMode } from '../shared/jobs';
import { modeStages, type EngineStage } from '../shared/detection-plan';
import { PROBE_SUITE, generateCanary, type ProbeDefinition } from './vendor/bazaarlink/probe-suite';
import { BIAS_PROBES } from './vendor/bazaarlink/sub-model-bias-probes';
import { CANARY_BENCH } from './vendor/bazaarlink/canary-bench';
import { LEVELS, buildCanaries, buildMessage } from './vendor/bazaarlink/context-check';

export const engineVersion = 'llmprobe-fdd5300b-v3';
export const enginePackage = 'Bazaarlinkorg/LLMprobe-engine';
export const engineSource = 'https://github.com/Bazaarlinkorg/LLMprobe-engine/tree/fdd5300b1320cc2a59732fbc35b8b07e481fe25b';
export function stageFor(p: ProbeDefinition): EngineStage {
  if(p.multimodalContent)return 'multimodal';
  if(p.id.startsWith('v3e_'))return 'behavior';
  if(p.group==='submodel')return 'submodel';
  if(p.group==='identity')return 'identity';
  if(p.group==='security')return 'security';
  if(p.group==='quality')return 'quality';
  if(p.group==='signature')return 'signature';
  return 'integrity';
}
const base = {system:'',expected:'',description:'',enabled:true,quick:false,sourceUrl:engineSource,checker:'bazaar' as const,category:'consistency' as const};
function suitePlan(p: ProbeDefinition): Probe[] {
  const exact=p.scoring==='exact_match'||p.scoring==='exact_response';
  const canary=p.dynamicCanary?generateCanary():undefined;
  const probe:Probe={...base,id:'engine:'+p.id,benchmarkId:p.id,name:p.label,stage:stageFor(p),
    prompt:canary?p.prompt.replace(p.canaryPlaceholder??'{CANARY}',canary):p.prompt,
    system:p.systemPrompt??'',description:p.description,expected:canary??p.expectedExact??p.expectedContains??'',
    neutral:p.neutral,media:p.multimodalContent,
    parameters:{max_tokens:p.maxTokens??(exact?64:1024),temperature:exact?0:.3,
      stream:!['header_check','channel_signature'].includes(p.scoring),canary}};
  if(p.scoring==='thinking_check')probe.parameters={...probe.parameters,max_tokens:2048,thinking:true};
  if(p.scoring==='consistency_check')return [1,2].map(n=>({...probe,id:probe.id+':'+n,neutral:n===1,
    parameters:{...probe.parameters,max_tokens:32,temperature:.7}}));
  if(p.scoring==='adaptive_check')return [
    {...probe,id:probe.id+':1',neutral:true,parameters:{max_tokens:256,temperature:0,stream:true}},
    {...probe,id:probe.id+':2',prompt:p.adaptiveTriggerPrompt!,parameters:{max_tokens:256,temperature:0,stream:true}},
  ];
  if(p.scoring==='context_check')return LEVELS.map(chars=>{
    const canaries=buildCanaries(5);
    return {...probe,id:probe.id+':'+chars,name:p.label+' · '+chars/1000+'K',prompt:buildMessage(chars,canaries),
      expected:canaries.join('\n'),parameters:{max_tokens:256,temperature:0,stream:true}};
  });
  return [probe];
}
/** Both paid suites share one public bank and its original calibration. Coverage
 * differs by category; no arbitrary weighted identity score and no numeric-array probes. */
export function enginePlan(mode: Exclude<DetectionMode,'quick'>): Probe[] {
  const stages=modeStages[mode];
  const probes=PROBE_SUITE.filter(p=>stages.includes(stageFor(p))).flatMap(suitePlan);
  probes.push(...BIAS_PROBES.flatMap(p=>Array.from({length:p.samples},(_,i):Probe=>({...base,
    id:`v3h:${p.id}:${i+1}`,benchmarkId:p.id,name:`V3H · ${p.id} · ${i+1}/${p.samples}`,
    stage:'submodel',neutral:true,prompt:p.prompt,parameters:{max_tokens:32,temperature:1,stream:true}}))));
  probes.push(...CANARY_BENCH.map((p):Probe=>({...base,id:'canary:'+p.id,benchmarkId:p.id,
    stage:'quality',category:'reasoning',name:'Canary · '+p.id,prompt:p.prompt,
    expected:p.expectedExact??p.expectedRegex??'',parameters:{max_tokens:256,temperature:0,stream:true}})));
  if(mode==='full') {
    // The README's signature check is exported separately from PROBE_SUITE.
    // Reuse the published thinking probe as the signature collection request.
    const collection=probes.find(p=>p.benchmarkId==='thinking_block')!;
    collection.parameters={...collection.parameters,signaturePhase:'collect'};
    for(const phase of ['valid','tampered'] as const)probes.push({...base,id:'signature:'+phase,
      benchmarkId:'ac5_signature_verify',stage:'signature',name:phase==='valid'?'原始签名回传':'签名篡改对照',
      prompt:collection.prompt,parameters:{signaturePhase:phase},neutral:phase==='valid'});
  }
  return probes.sort((a,b)=>stages.indexOf(a.stage as EngineStage)-stages.indexOf(b.stage as EngineStage));
}
export const engineCounts={quick:3,advanced:enginePlan('advanced').length,full:enginePlan('full').length};
