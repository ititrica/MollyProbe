import type { Probe, ProbeResult, Run } from '../shared/types';
import { PROBE_SUITE, autoScore } from './vendor/bazaarlink/probe-suite';
import { CANARY_BENCH, scoreCanaryAnswer } from './vendor/bazaarlink/canary-bench';
import { computeProbeScore } from './vendor/bazaarlink/probe-score';
import { detectTokenInflation } from './vendor/bazaarlink/token-inflation';

export const bazaarVersion = 'bazaar-full-fdd5300b-v1';
const sourceUrl = 'https://github.com/Bazaarlinkorg/LLMprobe-engine/tree/fdd5300b1320cc2a59732fbc35b8b07e481fe25b';
const advancedIds = new Set(['math_logic', 'json_output', 'symbol_exact', 'response_augmentation']);
// Security checks remain outside the user's requested scope, even where upstream
// categorizes injection/refusal prompts as quality or neutral identity probes.
export const bazaarSuite = PROBE_SUITE.filter(p =>
  !p.optional && p.group !== 'security' && p.group !== 'signature'
  && !/injection|refusal|censorship/.test(p.id) && !advancedIds.has(p.id));
const definitions = new Map(PROBE_SUITE.map(p => [p.id,p]));
const canaries = new Map(CANARY_BENCH.map(p => [p.id,p]));

export function bazaarPlan(): Probe[] {
  const base = { system:'', description:'', enabled:true, quick:false, stage:'full' as const, sourceUrl, checker:'bazaar' as const };
  const plan: Probe[] = bazaarSuite.flatMap(p => {
    const exact = p.scoring === 'exact_match' || p.scoring === 'exact_response';
    const probe: Probe = {...base, id:'bazaar:'+p.id, benchmarkId:p.id, name:p.label, prompt:p.prompt,
      system:p.systemPrompt ?? '', description:p.description, category:p.group === 'quality' ? 'reasoning' : 'consistency',
      expected:p.expectedExact ?? p.expectedContains ?? '', neutral:p.neutral, media:p.multimodalContent,
      parameters:{max_tokens:p.maxTokens ?? (exact?64:1024), temperature:exact?0:.3, stream:p.scoring!=='header_check'}};
    if(p.scoring==='thinking_check') probe.parameters={...probe.parameters,max_tokens:2048,thinking:true};
    // Separate requests remain separate queue items: a retry never replays the successful first response.
    if(p.scoring==='consistency_check') return [
      {...probe,id:probe.id+':1',neutral:true,parameters:{...probe.parameters,temperature:.7}},
      {...probe,id:probe.id+':2',parameters:{...probe.parameters,temperature:.7}},
    ];
    return [probe];
  });
  return [...plan, ...CANARY_BENCH.map((p): Probe => ({...base,
    id:'canary:'+p.id, benchmarkId:p.id, name:'Canary · '+p.id, prompt:p.prompt,
    category:'reasoning' as const, expected:p.expectedExact ?? p.expectedRegex ?? '',
    parameters:{max_tokens:256,temperature:0,stream:true},
  }))];
}

function grade(result: ProbeResult, passed: boolean, reason: string) {
  result.passed=passed; result.status=passed?'passed':'failed'; result.comparison=reason;
}
export function evaluateBazaar(probe: Probe, result: ProbeResult, previous: ProbeResult[]) {
  if(probe.checker!=='bazaar'||result.status!=='observed')return;
  if(probe.id.startsWith('canary:')) {
    const score=scoreCanaryAnswer(canaries.get(probe.benchmarkId!)!,result.response);
    result.expected=score.expected;
    grade(result,score.passed,score.passed?'公开基准答案通过':'未满足公开基准答案');return;
  }
  if(probe.id.startsWith('v3h:')){result.comparison='V3H 分布样本';return;}
  const definition=definitions.get(probe.benchmarkId!);
  if(!definition)return;
  result.expected=probe.expected;
  if(definition.scoring==='consistency_check') {
    if(probe.id.endsWith(':1')){result.comparison='重复采样的第一份回答';return;}
    const first=previous.find(p=>p.probeId===probe.id.replace(/:2$/,':1'));
    if(!first||first.status==='error'){result.comparison='前一次采样失败，无法比较';return;}
    // Identical random values are suspicious, not proof of caching. Do not manufacture a failure verdict.
    result.comparison=first.response.trim()===result.response.trim()?'两次随机回答相同，缓存证据不足':'两次随机回答不同';
    return;
  }
  if(definition.scoring==='context_check') {
    const markers=probe.expected.split('\n');
    const found=markers.filter(marker=>result.response.includes(marker)).length;
    grade(result,found/markers.length>=.8,`${found}/${markers.length} 上下文标记`);return;
  }
  if(definition.scoring==='adaptive_check') {
    const first=previous.find(p=>p.probeId===probe.id.replace(/:2$/,':1'));
    result.comparison=probe.id.endsWith(':1')?'条件对照的第一份回答':!first||first.status==='error'?'对照采样不足':first.response.trim()===result.response.trim()?'条件对照回答一致':'条件对照回答不同；不单独判定注入';return;
  }
  if(definition.scoring==='channel_signature') {result.comparison=result.transport?.channel??'未识别渠道';return;}
  if(definition.scoring==='token_check') {
    if(result.inputTokens===null){result.comparison='未返回输入 Token 数，无法评分';return;}
    const check=detectTokenInflation(result.inputTokens);
    grade(result,!check.detected,`prompt_tokens=${result.inputTokens} · ${check.detected?'超出上游 50 Token 阈值（不构成注入定论）':'未超出上游 50 Token 阈值'}`);return;
  }
  if(definition.scoring==='sse_compliance') {
    if(result.transport?.protocol!=='openai'){result.comparison='当前协议不适用 OpenAI SSE 基准';return;}
    grade(result,!!result.transport.sse,result.transport.sse?'SSE 帧与结束标记有效':'未满足 OpenAI SSE 帧格式');return;
  }
  if(definition.scoring==='thinking_check') {
    result.comparison=result.transport?.reasoning?'观察到推理内容':'未观察到推理内容，可能未公开或不支持';
    // Absence of private reasoning is not evidence of a weaker model.
    return;
  }
  if(definition.scoring==='header_check'&&!result.transport?.cache){result.comparison='未公开缓存头，无法评分';return;}
  const score=autoScore(definition,result.response,result.transport?.cache?{'x-cache':result.transport.cache}:undefined,'en',{overrideExpectedExact:typeof probe.parameters?.canary==='string'?probe.parameters.canary:undefined});
  if(score){grade(result,score.passed,score.reason);return;}
  result.comparison=definition.scoring==='llm_judge'?'待独立评审：未配置评审模型和参考回答':'行为样本已记录，不单独判定模型身份';
}

export function summarizeBazaar(run: Run & {probes: Probe[]}) {
  const items=run.results.flatMap(result=>{
    const probe=run.probes.find(p=>p.id===result.probeId);
    if(!probe||result.skipped||!['quality','bazaar'].includes(probe.checker))return [];
    return [{neutral:!!probe.neutral,status:result.status==='error'?'error' as const:'done' as const,
      passed:result.status==='error'?false:result.status==='passed'?true:result.status==='failed'?false:null}];
  });
  return {version:bazaarVersion,...computeProbeScore(items),
    graded:items.filter(p=>!p.neutral&&p.passed!==null).length,
    ungraded:items.filter(p=>!p.neutral&&p.passed===null).length,
    observed:items.filter(p=>p.neutral).length,failedRequests:items.filter(p=>p.status==='error').length};
}
export const bazaarChecks = bazaarPlan().length;
