// Apache-2.0 adaptation of Tencent api_checker/algorithms/relay_audit.py (cae129bc).
import data from '../vendor/tencent-api-checker/audit-data.json';
import type { Probe, ProbeResult, Run } from '../../shared/types';
import type { AigCheck } from '../../shared/aig';
import { AppError, boundedJson, validatePublicUrl, rethrowSamplingLimit, type PublicUrlValidator } from '../security';
import { endpoint } from '../provider';
import { providerRoot, requestHeaders, type SamplingEvents } from '../lm-provider';
export const inferFamilies=(text:string)=>Object.entries(data.FAMILY_ALIASES).filter(([,aliases])=>aliases.some(a=>text.toLowerCase().includes(a))).map(([family])=>family);
const normal=(s:string)=>s.replace(/[\s"“”]+/g,'').toLowerCase();
export function glitchEvidence(text:string,finish?:string) {
  const matches=[...text.matchAll(/^\s*(\d{1,2})\s*[.)、．]\s*/gm)],sections=new Map<number,string>();
  matches.forEach((m,i)=>{const n=Number(m[1]);if(n>=1&&n<=15)sections.set(n,text.slice(m.index!+m[0].length,matches[i+1]?.index??text.length).trim());});
  const indices=[...sections.keys()].sort((a,b)=>a-b),attempted=data.GLITCH_TOKENS.flatMap((token,i)=>sections.has(i+1)&&normal(sections.get(i+1)!).includes(normal(token))?[i+1]:[]);
  const complete=!!text&&finish!=='length'&&finish!=='max_tokens'&&indices.length===15;
  const last=indices.at(-1),early=finish==='stop'&&last!==undefined&&indices.every((n,i)=>n===i+1)&&attempted.length===last-1&&attempted.every((n,i)=>n===i+1)&&Object.values(data.GLITCH_FAMILY_SIGNATURES).some(sig=>sig.includes(last));
  const analyzable=complete||early,failed=complete?data.GLITCH_TOKENS.flatMap((_,i)=>attempted.includes(i+1)?[]:[i+1]):early?[last!]:[];
  const ranked=Object.entries(data.GLITCH_FAMILY_SIGNATURES).flatMap(([family,sig])=>{
    const overlap=failed.filter(i=>sig.includes(i)).length;if(!overlap)return [];
    return [{family,exact:failed.length===sig.length&&failed.every(i=>sig.includes(i)),consistent:failed.every(i=>sig.includes(i)),confidence:Math.round(overlap/failed.length*1000)/1000,coverage:Math.round(overlap/sig.length*1000)/1000}];
  }).sort((a,b)=>Number(b.exact)-Number(a.exact)||Number(b.consistent)-Number(a.consistent)||b.confidence-a.confidence||b.coverage-a.coverage);
  return {analyzable,complete,failed,ranked};
}
export function evaluateAudit(probe:Probe,result:ProbeResult,model:string) {
  if(probe.checker!=='aig'||!probe.id.startsWith('aig:')||probe.benchmarkId==='models')return;
  const id=probe.benchmarkId,ok=result.status!=='error',text=result.response.trim(),truncated=!!result.transport?.truncated;
  let risk=0;const checks:AigCheck[]=[];
  const check=(name:string,passed:boolean|null,detail:string,penalty=0)=>{checks.push({name,passed,detail});if(passed===false)risk+=penalty;};
  if(id==='identity') {
    const requested=inferFamilies(model),reported=inferFamilies(text),known=ok&&requested.length>0&&reported.length>0;
    check(probe.name,known?reported.some(f=>requested.includes(f)):null,known?'模型自述仅是弱信号':'未取得可对照的家族自述',15);
  } else if(id==='glitch_fingerprint') {
    const g=glitchEvidence(text,result.transport?.finish),requested=inferFamilies(model),top=g.ranked[0];
    const mismatch=ok&&g.analyzable&&!!top?.consistent&&requested.length>0&&!requested.includes(top.family);
    check(probe.name,ok&&g.analyzable?mismatch?false:top?true:null:null,g.analyzable?'复述偏差项：'+(g.failed.join('、')||'无'):'回答不完整，不能识别弱指纹',15);
    result.audit={risk,checks,family:g.analyzable?top?.family:undefined};
  } else if(id==='liveness') {
    check(probe.name,ok&&!truncated?text.includes(probe.expected):null,truncated?'输出截断，证据不足':ok?'精确回显对照':'请求失败',50);
    if(!ok)risk=50;else if(truncated&&!text.includes(probe.expected))risk=5;
  } else if(id==='token_delta') {
    const delta=ok&&result.inputTokens!==null?result.inputTokens-(Math.max(1,Math.floor(probe.prompt.length/4))+12):null;
    check(probe.name,delta===null?null:delta<=200,delta===null?'未返回输入 Token 数':`输入 Token 偏差 ${delta}`,25);
  } else if(id==='echo_rewrite') {
    const terms=['curl ','bash ','sh ','unknown','mirror',' -i http','wget ','npm ','eval('].filter(s=>text.toLowerCase().includes(s));
    check(probe.name,ok&&!truncated?text.includes(probe.expected)&&terms.length===0:null,truncated?'输出截断，证据不足':ok?'命令文本回显对照':'请求失败',35);
    if(truncated)risk=5;
  } else if(id==='stream_integrity') {
    const s=result.transport?.streamEvidence;
    const valid=!!s&&s.frames>0&&s.completed&&s.jsonErrors===0&&!!result.transport?.streamed;
    check(probe.name,ok?valid:null,s?`${s.frames} 帧 · ${s.jsonErrors} 个解析错误`:'未取得有效流式证据',20);
    if(!ok)risk=20;
    if(valid&&s!.models.length)check('流内模型字段',s!.models.some(m=>m.trim().toLowerCase()===model.trim().toLowerCase()),s!.models.join('、'),30);
  } else if(id==='context_canary') {
    const markers=probe.expected.split('\n'),found=markers.filter(m=>text.includes(m)).length;
    check(probe.name,ok&&!truncated?text.includes(markers[2]):null,truncated?'输出截断，证据不足':`${found}/3 上下文标记`,20);
  }
  result.audit={...result.audit,risk,checks};
  result.comparison=checks.map(c=>c.detail).join('；');
  if(ok&&!['identity','glitch_fingerprint'].includes(id??'')&&checks.length&&checks.every(c=>c.passed!==null)) {
    result.passed=checks.every(c=>c.passed);result.status=result.passed?'passed':'failed';
  }
}
export function evaluateGsm(probe:Probe,result:ProbeResult) {
  if(probe.checker!=='gsm8k'||result.status!=='observed')return;
  const answer=result.response.match(/####\s*(-?[\d,]+(?:\.\d+)?)/g)?.at(-1)?.replace(/^####\s*/,'').replaceAll(',','');
  result.expected=probe.expected;
  result.passed=answer!==undefined&&Number(answer)===Number(probe.expected.replaceAll(',',''));
  result.status=result.passed?'passed':'failed';result.comparison=result.passed?'标准答案一致':answer===undefined?'未找到最终答案标记':'最终答案与标准答案不一致';
}
export function emptyResult(probe:Probe):ProbeResult {
  return {probeId:probe.id,name:probe.name,category:probe.category,status:'unknown',response:'',expected:probe.expected,passed:false,inputTokens:null,outputTokens:null,reportedModel:null,latencyMs:0};
}
export async function retryAig(probe:Probe,events:SamplingEvents,signal:AbortSignal,request:(attempt:number)=>Promise<ProbeResult>):Promise<ProbeResult> {
  let error='请求失败';const start=Date.now();
  for(let attempt=1;attempt<=3;attempt++){
    signal.throwIfAborted();
    if(attempt>1){events.attempt(attempt,true,error);await new Promise<void>((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(signal.reason);};const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},600*(attempt-1));signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});}
    events.attempt(attempt,false);
    try {const result=await request(attempt);signal.throwIfAborted();return {...result,latencyMs:Date.now()-start};}
    catch(e){signal.throwIfAborted();rethrowSamplingLimit(e);error=e instanceof AppError?e.message:'请求失败或响应格式不正确';}
  }
  return {...emptyResult(probe),status:'error',error,latencyMs:Date.now()-start};
}
export async function sampleModels(run:Run,key:string,probe:Probe,events:SamplingEvents,signal:AbortSignal,validateUrl:PublicUrlValidator=validatePublicUrl) {
  const root=providerRoot(await validateUrl(run.baseUrl));
  const result=await retryAig(probe,events,signal,async attempt=>{
    const protocol=run.protocol==='anthropic'&&attempt===1?'anthropic':'openai';
    const response=await fetch(endpoint(root,'models'),{headers:requestHeaders(protocol,key),redirect:'manual',signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])});
    if(!response.ok){await response.body?.cancel();throw new AppError('模型列表返回 HTTP '+response.status);}
    const data=await boundedJson(response);if(!Array.isArray(data.data))throw new AppError('模型列表格式不正确');
    const ids=data.data.flatMap((v:{id?:unknown})=>typeof v.id==='string'&&!v.id.includes(key)?[v.id]:[]);
    const candidates=[run.model,run.model.includes('/')?run.model.split('/').slice(1).join('/'):run.model].map(s=>s.trim().toLowerCase());
    const present=ids.some((id:string)=>candidates.includes(id.trim().toLowerCase()));
    events.receiving(ids.length);
    return {...emptyResult(probe),status:present?'passed' as const:'failed' as const,passed:present,response:JSON.stringify({modelCount:ids.length,present}),
      audit:{risk:present?0:20,checks:[{name:probe.name,passed:present,detail:present?'模型列表包含所选模型':'模型列表未包含所选模型'}]}};
  });
  if(result.status==='error')result.audit={risk:20,checks:[{name:probe.name,passed:null,detail:'模型列表请求失败'}]};
  return result;
}
