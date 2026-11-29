// Apache-2.0 adaptation of Tencent api_checker/algorithms/signature.py (cae129bc).
import type { Probe, ProbeResult, Run } from '../../shared/types';
import type { AigCheck, AigSummary } from '../../shared/aig';
import type { SamplingEvents } from '../lm-provider';
import { requestHeaders, providerRoot } from '../lm-provider';
import { endpoint } from '../provider';
import { AppError, boundedJson, validatePublicUrl, type PublicUrlValidator } from '../security';
import { emptyResult, retryAig } from './audit';
const suspects=['kiro','amazon q','bedrock','nova','titan','guardrails','aws','firewall'];
export interface SignatureContext {content?:Record<string,unknown>[];signature?:string;prompt?:string}
const entropy=(bytes:Uint8Array)=>{const counts=new Map<number,number>();for(const b of bytes)counts.set(b,(counts.get(b)??0)+1);return [...counts.values()].reduce((sum,n)=>{const p=n/bytes.length;return sum-p*Math.log2(p);},0);};
function fields(bytes:Uint8Array) {
  let i=0;const output:{field:number;wire:number;value:Uint8Array|bigint}[]=[];
  const varint=()=>{let v=0n;for(let shift=0n;shift<64n;shift+=7n){if(i>=bytes.length)throw Error('varint');const b=bytes[i++];v|=BigInt(b&127)<<shift;if(!(b&128))return v;}throw Error('varint');};
  while(i<bytes.length){const key=Number(varint()),wire=key&7;let value:Uint8Array|bigint;
    if(wire===0)value=varint();else if([1,2,5].includes(wire)){const size=wire===1?8:wire===5?4:Number(varint());if(i+size>bytes.length)throw Error('length');value=bytes.slice(i,i+size);i+=size;}else break;
    output.push({field:key>>3,wire,value});
  }return output;
}
export function parseSignature(signature:string) {
  let raw:Uint8Array;
  try{raw=Uint8Array.from(atob(signature.trim().padEnd(Math.ceil(signature.trim().length/4)*4,'=')),s=>s.charCodeAt(0));}catch{return {total:0,length:0,entropy:0,model:null as string|null,error:true};}
  const info={total:raw.length,length:raw.length,entropy:entropy(raw),model:null as string|null,error:!raw.length};
  const get=(bytes:Uint8Array,n:number)=>fields(bytes).find(f=>f.field===n&&f.wire===2)?.value as Uint8Array|undefined;
  try{const inner=get(raw,2);if(!inner)return info;const header=get(inner,1);if(header){const m=get(header,6);if(m)info.model=new TextDecoder('utf-8',{fatal:true}).decode(m);}const cipher=get(inner,5);if(cipher){info.length=cipher.length;info.entropy=entropy(cipher);}}catch{/* Opaque envelopes are accepted by the upstream parser. */}
  return info;
}
export function signatureStructure(signature:string) {
  const info=parseSignature(signature),ceiling=Math.min(8,Math.log2(Math.max(1,info.length)));
  return {info,passed:!info.error&&info.total>=32&&info.length>=16&&ceiling>0&&info.entropy/ceiling>=.85};
}
export async function sampleAigSignature(run:Run,key:string,probe:Probe,context:SignatureContext,events:SamplingEvents,signal:AbortSignal,validateUrl:PublicUrlValidator=validatePublicUrl) {
  signal.throwIfAborted();
  const phase=String(probe.parameters!.signaturePhase);
  if(run.protocol!=='anthropic')return {...emptyResult(probe),skipped:true,comparison:'当前协议不适用原生思考签名检测'};
  if(phase==='replay'&&!context.signature)return {...emptyResult(probe),skipped:true,comparison:'未取得可回放的签名'};
  const root=providerRoot(await validateUrl(run.baseUrl));
  return retryAig(probe,events,signal,async()=>{
    const body:Record<string,unknown>={model:run.model,max_tokens:probe.parameters!.max_tokens,messages:[{role:'user',content:probe.prompt}]};
    if(phase==='harvest')body.thinking={type:'adaptive',display:'omitted'};
    else if(phase==='replay')body.messages=[{role:'user',content:context.prompt},{role:'assistant',content:context.content},{role:'user',content:probe.prompt}];
    else if(typeof probe.parameters!.temperature==='number')body.temperature=probe.parameters!.temperature;
    const response=await fetch(endpoint(root,'messages'),{method:'POST',headers:requestHeaders('anthropic',key),body:JSON.stringify(body),redirect:'manual',signal:AbortSignal.any([signal,AbortSignal.timeout(120000)])});
    const raw=await boundedJson(response);
    if(JSON.stringify(raw).includes(key))throw new AppError('响应包含凭据回显，已丢弃。');
    if(!response.ok)throw new AppError('原生协议返回 HTTP '+response.status);
    if(!Array.isArray(raw.content))throw new AppError('原生协议未返回有效消息');
    const content=raw.content.filter((b:unknown)=>b&&typeof b==='object') as Record<string,unknown>[];
    const text=content.filter(b=>b.type==='text').map(b=>typeof b.text==='string'?b.text:'').join('').trim();
    const usage=raw.usage??{},count=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:null;
    const result:ProbeResult={...emptyResult(probe),status:'observed',response:text,reportedModel:typeof raw.model==='string'?raw.model:null,inputTokens:count(usage.input_tokens),outputTokens:count(usage.output_tokens)};
    events.receiving(text.length);
    const checks:AigCheck[]=[];
    const check=(name:string,passed:boolean,detail:string,weight=1,critical=false)=>checks.push({name,passed,detail,weight,critical});
    if(phase==='harvest') {
      const signed=content.filter(b=>b.type==='thinking'||b.type==='redacted_thinking');
      const signature=signed.map(block=>block.signature||(block.type==='redacted_thinking'?block.data:undefined)).filter(value=>typeof value==='string'&&value).at(-1);
      if(typeof signature==='string') {context.signature=signature;context.content=content;context.prompt=probe.prompt;}
      const structure=signatureStructure(typeof signature==='string'?signature:'');
      check('思考签名',typeof signature==='string'&&!structure.info.error,signature?'取得签名封装':'未返回可解析的签名',2,true);
      check('签名结构',structure.passed,`长度 ${structure.info.total} 字节`,1.5);
      check('返回模型字段',typeof raw.model==='string'&&raw.model.trim().toLowerCase()===run.model.trim().toLowerCase(),String(raw.model??'未返回模型字段'));
      check('思考用量',!!usage.output_tokens_details?.thinking_tokens||signed.length>0,signed.length?'观察到已签名思考块':'未返回思考用量或签名块');
      check('结束原因',['end_turn','max_tokens','stop_sequence','tool_use'].includes(raw.stop_reason),String(raw.stop_reason??'未返回结束原因'));
      check('用量统计',!!result.inputTokens&&!!result.outputTokens,`输入 ${result.inputTokens??'未知'} · 输出 ${result.outputTokens??'未知'}`);
    } else if(phase==='replay') {
      const cleaned=text.match(/<cot>([\s\S]*?)<\/cot>/i)?.[1]?.trim()??text.replace(/<\/?cot>/gi,'').trim();
      check('签名回放',!!cleaned&&!suspects.some(s=>cleaned.toLowerCase().includes(s)),cleaned?'接口接受回放并返回回答':'回放回答为空',2);
    } else if(phase==='headers') {
      const aws=[...response.headers.keys()].filter(h=>h.toLowerCase().includes('x-amz'));
      check('响应头指纹',!aws.length,aws.length?'出现 AWS 协议头':'未发现替身特征头');
    } else if(phase==='system') {
      const hits=suspects.filter(s=>text.toLowerCase().includes(s));check('系统提示词弱信号',!hits.length,hits.length?'出现上游弱信号关键词':'未发现上游弱信号关键词');
    }
    result.audit={risk:0,checks};result.comparison=checks.map(c=>c.detail).join('；');
    if(checks.length){result.passed=checks.every(c=>c.passed);result.status=result.passed?'passed':'failed';}
    return result;
  });
}
export function summarizeSignature(results:ProbeResult[]):AigSummary['signature'] {
  const signed=results.filter(r=>r.probeId.startsWith('aig-signature:'));
  const applicable=signed.filter(r=>!r.skipped);
  const checks=applicable.flatMap(r=>r.audit?.checks??[{name:r.name,passed:null,detail:'请求未完成'}]);
  const latencies=applicable.filter(r=>r.probeId.startsWith('aig-signature:latency:'));
  // Latency is a single upstream check, not three independent score votes.
  if(latencies.length===3) {
    const valid=latencies.every(r=>r.status!=='error'),avg=latencies.reduce((a,r)=>a+r.latencyMs,0)/3;
    checks.push({name:'延迟特征',passed:valid?avg>=100:null,detail:valid?`平均 ${Math.round(avg)} 毫秒`:'请求未完成',weight:1});
  }
  if(!applicable.length||checks.some(c=>c.passed===null))return {score:null,verdict:'unavailable',checks};
  const total=checks.reduce((n,c)=>n+(c.weight??1),0),pass=checks.reduce((n,c)=>n+(c.passed?(c.weight??1):0),0),raw=total?100*pass/total:0;
  const criticalFailed=checks.some(c=>c.critical&&!c.passed);
  const verdict=criticalFailed?(raw<50?'proxy':'suspect'):raw>=85?'native':'suspect';
  return {score:Math.max(80,Math.min(100,raw)),verdict,checks};
}
