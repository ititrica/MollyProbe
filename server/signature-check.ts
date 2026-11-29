import type { Probe, ProbeResult, Run } from '../shared/types';
import { maxSampleAttempts } from '../shared/types';
import { AppError, boundedJson, validatePublicUrl } from './security';
import { endpoint } from './provider';
import { probeBody, providerRoot, requestHeaders, type SamplingEvents } from './lm-provider';
import { buildRoundtripBody, extractThinkingBlock, type AnthropicThinkingBlock } from './vendor/bazaarlink/signature-probe';

// Opaque signatures and thinking blocks are transient, like the API key. They
// never enter the run, a database, logs, public history or downloadable reports.
export interface SignatureContext { block?:AnthropicThinkingBlock; answer?:string; prompt?:string; validAccepted?:boolean }
export async function sampleSignature(run:Run,key:string,probe:Probe,context:SignatureContext,events:SamplingEvents,signal?:AbortSignal):Promise<ProbeResult> {
  signal?.throwIfAborted();
  const phase=probe.parameters?.signaturePhase;
  const result:ProbeResult={probeId:probe.id,name:probe.name,category:probe.category,status:'unknown',response:'',expected:'',passed:false,
    latencyMs:0,inputTokens:null,outputTokens:null,reportedModel:null};
  const skip=(reason:string)=>({...result,skipped:true,comparison:reason});
  if(run.protocol!=='anthropic')return skip('当前接口不支持原生签名验证');
  if(phase!=='collect'&&!context.block)return skip('未取得可回传的原生签名');
  if(phase==='tampered'&&!context.validAccepted)return skip('原始签名未通过，无法执行篡改对照');
  const root=providerRoot(await validatePublicUrl(run.baseUrl));
  const start=Date.now();
  for(let attempt=1;attempt<=maxSampleAttempts;attempt++){
    signal?.throwIfAborted();
    if(attempt>1){
      events.attempt(attempt,true,result.error);
      await new Promise<void>((resolve,reject)=>{
        const stop=()=>{clearTimeout(timer);reject(signal?.reason);};
        const timer=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},600*(attempt-1));
        signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
      });
    }
    events.attempt(attempt,false);
    try {
      let body:Record<string,unknown>;
      if(phase==='collect')body={...probeBody('anthropic',run.model,probe),stream:false};
      else {
        const block={...context.block!};
        if(phase==='tampered')block.signature=(block.signature[0]==='a'?'b':'a')+block.signature.slice(1);
        body=buildRoundtripBody({model:run.model,originalUserPrompt:context.prompt!,thinkingBlock:block,
          assistantText:context.answer!,followUpUserPrompt:context.prompt!});
        // Upstream's helper sets max_tokens=512 below its 1024 thinking budget.
        // Use the collection probe's valid 2048 budget; prompts remain original.
        body.max_tokens=2048;body.stream=false;
      }
      const response=await fetch(endpoint(root,'messages'),{method:'POST',headers:requestHeaders('anthropic',key),body:JSON.stringify(body),
        redirect:'manual',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(120000)]):AbortSignal.timeout(120000)});
      const data=await boundedJson(response);
      if(JSON.stringify(data).includes(key))throw new AppError('响应包含凭据回显，已丢弃。');
      const signatureRejected=response.status===400&&/signature/i.test(String(data?.error?.message))&&/invalid|verif|mismatch|incorrect|malformed/i.test(String(data?.error?.message));
      if(!response.ok&&!signatureRejected)throw new AppError('签名接口返回 HTTP '+response.status+'。');
      if(response.ok&&!Array.isArray(data?.content))throw new AppError('签名接口未返回有效消息。');
      const text=(data.content??[]).filter((b:{type?:string})=>b.type==='text').map((b:{text?:string})=>b.text??'').join('');
      events.receiving(text.length);
      result.latencyMs=Date.now()-start;
      const usage=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
      result.inputTokens=usage(data.usage?.input_tokens);result.outputTokens=usage(data.usage?.output_tokens);
      delete result.error;
      if(phase==='collect'){
        if(!response.ok)throw new AppError('无法取得签名样本。');
        context.block=extractThinkingBlock(data)??undefined;context.answer=text;context.prompt=probe.prompt;
        result.response=text;result.status='observed';result.transport={protocol:'anthropic',streamed:false,reasoning:!!context.block};
        return result;
      }
      if(phase==='valid'){
        context.validAccepted=response.ok;
        result.passed=response.ok;result.status=response.ok?'passed':'failed';
        result.comparison=response.ok?'原始签名回传被接受':'原始签名被拒绝';
      }else{
        result.passed=signatureRejected;result.status=signatureRejected?'passed':'failed';
        result.comparison=signatureRejected?'篡改签名被拒绝':'篡改签名仍被接受';
      }
      return result;
    }catch(error){
      signal?.throwIfAborted();result.status='error';result.error=error instanceof AppError?error.message:'签名请求中断，请重试。';
    }
  }
  result.latencyMs=Date.now()-start;return result;
}
