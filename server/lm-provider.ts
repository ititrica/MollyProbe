import { recoverEngineCompletion } from './engine-completion';
import { classifyChannelSignature } from './vendor/bazaarlink/channel-signature';
import type { Probe, ProbeResult, Protocol, Run } from '../shared/types';
import { maxSampleAttempts } from '../shared/types';
import { completionBody, parseNumbers, readCompletion } from './vendor/lm-detector/core.mjs';
import { AppError, maskSecret, validatePublicUrl, boundedJson } from './security';
import { endpoint } from './provider';
import { checkSSECompliance } from './vendor/bazaarlink/sse-compliance';

const paths: Record<Protocol,string> = { openai: 'chat/completions', responses: 'responses', anthropic: 'messages' };
const tryNext = new Set([400, 401, 403, 404, 405, 415, 422, 501]);
export function providerRoot(url: string) {
  return url.replace(/\/(?:chat\/completions|responses|messages|models)\/?$/, '');
}
export function requestHeaders(protocol: Protocol, key: string) {
  const headers = new Headers({ 'Content-Type':'application/json', Accept:'text/event-stream, application/json' });
  if (protocol === 'anthropic') {
    headers.set('x-api-key', key);
    headers.set('anthropic-version','2023-06-01');
  } else headers.set('Authorization', 'Bearer ' + key);
  return headers;
}
export async function discoverModels(baseUrl: string, key: string) {
  const root = providerRoot(await validatePublicUrl(baseUrl));
  let status = 0;
  for (const protocol of ['openai','anthropic'] as const) {
    let response: Response;
    try {
      response = await fetch(endpoint(root, 'models'), {
        headers: requestHeaders(protocol, key), redirect: 'manual', signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new AppError('无法连接模型列表接口，可手动输入模型。', 502);
    }
    status = response.status;
    if (!response.ok) {
      await response.body?.cancel();
      if (tryNext.has(status)) continue;
      break;
    }
    if (response.headers.get('content-type')?.includes('html')) { await response.body?.cancel(); continue; }
    const data = await boundedJson(response);
    if (!Array.isArray(data?.data)) continue;
    const ids = data.data.map((m: {id?:unknown}) => m?.id).filter((id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 160 && !id.includes(key));
    return [...new Set<string>(ids)].sort().slice(0,500);
  }
  throw new AppError('无法获取模型列表（HTTP ' + status + '），可手动输入模型。',502);
}

// Keep the wire-size bound while letting the upstream parser consume each SSE frame immediately.
function boundedResponse(response: Response, observe?: (chunk: Uint8Array) => void) {
  if (!response.body) throw new AppError('上游返回空响应。',502);
  const reader = response.body.getReader();
  let size = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const {done, value} = await reader.read();
      if (done) { controller.close(); return; }
      size += value.byteLength;
      if (size > 1048576) {
        await reader.cancel();
        controller.error(new AppError('上游响应超过 1 MiB。',502));
        return;
      }
      observe?.(value);
      controller.enqueue(value);
    },
    cancel: reason => reader.cancel(reason),
  });
  return new Response(stream, {headers: response.headers});
}

/** Map the same pinned public probe into each supported wire protocol. */
export function probeBody(protocol: Protocol, model: string, probe: Probe) {
  const body = completionBody({format:protocol,model,effort:'',stream:true},probe.prompt);
  if(protocol==='openai'){delete body.max_tokens;body.stream_options={include_usage:true};}
  if(protocol==='responses')delete body.max_output_tokens;
  if(probe.checker==='fingerprint')return body;
  const params=probe.parameters??{};
  body.stream=params.stream!==false;
  if(!body.stream)delete body.stream_options;
  if(typeof params.max_tokens==='number')body[protocol==='responses'?'max_output_tokens':'max_tokens']=params.max_tokens;
  if(typeof params.temperature==='number')body.temperature=params.temperature;
  if(protocol==='responses') {
    if(probe.system)body.instructions=probe.system;
    const content: unknown[]=[{type:'input_text',text:probe.prompt}];
    if(probe.media) content.unshift(probe.media.kind==='image'
      ? {type:'input_image',image_url:`data:${probe.media.mediaType};base64,${probe.media.dataB64}`}
      : {type:'input_file',filename:'probe.pdf',file_data:`data:${probe.media.mediaType};base64,${probe.media.dataB64}`});
    body.input=[{role:'user',content}];
  } else {
    const content: unknown[]=[{type:'text',text:probe.prompt}];
    if(probe.media) {
      const media=probe.media;
      content.unshift(protocol==='anthropic'
        ? {type:media.kind==='image'?'image':'document',source:{type:'base64',media_type:media.mediaType,data:media.dataB64}}
        : media.kind==='image'?{type:'image_url',image_url:{url:`data:${media.mediaType};base64,${media.dataB64}`}}
          : {type:'file',file:{filename:'probe.pdf',file_data:`data:${media.mediaType};base64,${media.dataB64}`}});
    }
    body.messages=[...(probe.system&&protocol==='openai'?[{role:'system',content:probe.system}]:[]),{role:'user',content:probe.media?content:probe.prompt}];
    if(protocol==='anthropic'&&probe.system)body.system=probe.system;
  }
  if(params.thinking) {
    // Native reasoning options only where the protocol defines them; don't send
    // Anthropic-specific beta parameters to an unrelated Chat Completions API.
    if(protocol==='anthropic'){body.thinking={type:'enabled',budget_tokens:1024};delete body.temperature;}
    if(protocol==='responses'){body.reasoning={effort:'medium'};delete body.temperature;}
  }
  return body;
}
export interface SamplingEvents {
  attempt(number: number, retrying: boolean, error?: string): void;
  receiving(count: number): void;
}
export async function sampleLm(run: Run, apiKey:string, probe:Probe, events?:SamplingEvents, signal?:AbortSignal):Promise<ProbeResult> {
  signal?.throwIfAborted();
  const preferred: Protocol = run.baseUrl.endsWith('/messages') ? 'anthropic'
    : run.baseUrl.endsWith('/responses') ? 'responses' : run.baseUrl.endsWith('/chat/completions') ? 'openai'
    : /claude/i.test(run.model) ? 'anthropic' : /gpt|^o[1-9]/i.test(run.model) ? 'responses' : 'openai';
  const order = run.protocol === 'auto' ? [...new Set<Protocol>([preferred,'openai','responses','anthropic'])] : [run.protocol];
  const start = Date.now();
  const result: ProbeResult = {probeId:probe.id,cellId:probe.cellId,name:probe.name,category:probe.category,status:'error',
    response:'',expected:'',passed:false,latencyMs:0,inputTokens:null,outputTokens:null,reportedModel:null};
  const expected = probe.checker === 'fingerprint' ? Number(probe.parameters?.expected_count) : undefined;
  const cap = events ? expected : undefined;
  let protocolIndex = 0;
  const root = providerRoot(await validatePublicUrl(run.baseUrl));
  // Legacy browser-stepped runs may negotiate a protocol, but are never automatically replayed.
  const budget = events ? maxSampleAttempts : order.length;
  for (let attempt = 1; attempt <= budget; attempt++) {
    signal?.throwIfAborted();
    const protocol = order[protocolIndex];
    if (attempt > 1 && events) {
      events.attempt(attempt,true,result.error);
      await new Promise<void>((resolve,reject) => {
        const stop=()=>{clearTimeout(timer);reject(signal?.reason);};
        const timer=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},600*(attempt-1));
        signal?.addEventListener('abort',stop,{once:true});
        if(signal?.aborted)stop();
      });
    }
    events?.attempt(attempt,false);
    let fallback = false;
    try {
      const body = probeBody(protocol,run.model,probe);
      const response = await fetch(endpoint(root,paths[protocol]), {method:'POST',headers:requestHeaders(protocol,apiKey),
        body:JSON.stringify(body),redirect:'manual',signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000)});
      if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
        await response.body?.cancel();
        fallback = (tryNext.has(response.status) || response.ok) && protocolIndex + 1 < order.length;
        throw new AppError('采样接口 ' + paths[protocol] + ' 返回 HTTP ' + response.status + '。');
      }
      let received = 0;
      let firstTextAt:number|undefined;
      events?.receiving(0);
      const validateText = (text: string) => {
        if (text.includes(apiKey)) throw new AppError('响应包含凭据回显，已丢弃。');
        if (text.length > 65536) throw new AppError('回答超过长度上限。');
      };
      const onText = (text: string) => {
        validateText(text);
        if(text.length)firstTextAt??=Date.now();
        if (!events) return;
        received = expected ? Math.min(expected,parseNumbers(text.replace(/\d+$/, '')).length) : text.length;
        events.receiving(received);
      };
      // The upstream reader drains usage briefly after a relaxed cap when a meter is attached.
      let reasoning=false;
      const meter = {update:validateText, reasoning() { reasoning=true;events?.receiving(received); }};
      const streamed=!!response.headers.get('content-type')?.includes('text/event-stream');
      const lines:string[]=[];let wire='';const decoder=new TextDecoder();
      const observe=probe.benchmarkId==='sse_compliance'&&streamed&&protocol==='openai'?(chunk:Uint8Array)=>{
        wire+=decoder.decode(chunk,{stream:true});const pieces=wire.split('\n');wire=pieces.pop()??'';
        for(const line of pieces)if(line.startsWith('data:'))lines.push(line.slice(5).trim());
      }:undefined;
      let reply:Awaited<ReturnType<typeof readCompletion>>;
      let nativeRefusal=false,truncated=false;
      try { reply=await readCompletion(boundedResponse(response,observe),protocol,onText,undefined,cap,meter); }
      catch(error) {
        const recovered=probe.checker==='bazaar'?recoverEngineCompletion(error,protocol):null;
        if(!recovered)throw error;
        ({reply,nativeRefusal,truncated}=recovered);
      }
      if(observe){wire+=decoder.decode();if(wire.startsWith('data:'))lines.push(wire.slice(5).trim());}
      signal?.throwIfAborted();
      validateText(reply.text);
      if (!reply.text.trim()&&!nativeRefusal) throw new AppError('上游返回空回答。');
      const numbers = expected ? parseNumbers(reply.text).length : 0;
      if (expected && numbers < Math.max(80,Math.ceil(expected*.55))) throw new AppError('回答中的有效数字不足。');
      events?.receiving(expected ? Math.min(numbers,expected) : reply.text.length);
      run.protocol = protocol;
      result.reportedModel = reply.responseModel ? maskSecret(reply.responseModel,apiKey).slice(0,200) : null;
      const count = (n:unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n>=0 ? n : null;
      result.inputTokens = count(reply.usage?.input_tokens ?? reply.usage?.prompt_tokens);
      result.outputTokens = count(reply.usage?.output_tokens ?? reply.usage?.completion_tokens);
      result.response = reply.text;
      if(probe.checker==='bazaar')result.transport={protocol,streamed,reasoning,nativeRefusal,truncated,
        ttftMs:firstTextAt?firstTextAt-start:undefined,
        channel:probe.benchmarkId==='channel_signature'?classifyChannelSignature({headers:Object.fromEntries(response.headers),messageId:null,rawBody:reply.text}).channel:undefined,
        cache:response.headers.has('x-cache')?maskSecret(response.headers.get('x-cache')!,apiKey).slice(0,100):undefined,
        sse:observe?checkSSECompliance(lines).passed:streamed?undefined:false};
      result.status = 'observed';
      delete result.error;
      break;
    } catch (error) {
      signal?.throwIfAborted();
      result.error = error instanceof AppError ? error.message : '上游请求中断或回复不完整，此次采样未计入。';
      if (fallback) protocolIndex++;
      else if (!events) break;
    }
  }
  result.latencyMs = Date.now()-start;
  return result;
}
