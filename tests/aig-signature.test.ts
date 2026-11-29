import { afterEach,describe,it,expect,vi } from 'vitest';
import type { Probe,Run } from '../shared/types';
import { sampleAigSignature,summarizeSignature,type SignatureContext } from '../server/aig/signature';
import { retryAig,emptyResult } from '../server/aig/audit';
const key='local-fixture-key-never-persist';
const run={protocol:'anthropic',baseUrl:'https://example.com/v1',model:'claude-fixture'} as Run;
const probe=(phase:string):Probe=>({id:'aig-signature:'+phase,name:phase,prompt:phase==='replay'?'Reply with exactly: OK':'What is 17 * 23? Think carefully.',parameters:{signaturePhase:phase,max_tokens:phase==='harvest'?8000:4096},checker:'aig',category:'consistency',description:'',system:'',expected:'',enabled:true,quick:false});
const events=()=>({attempt:vi.fn(),receiving:vi.fn()});
const signature=Buffer.from(Array.from({length:256},(_,i)=>i)).toString('base64');
const signed=[{type:'thinking',thinking:'private reasoning fixture',signature},{type:'text',text:'391'}];
const answer=(content:unknown=signed)=>({model:run.model,content,usage:{input_tokens:42,output_tokens:12},stop_reason:'end_turn'});
function mockNetwork(reply:(body:Record<string,any>,count:number)=>Response){
 const bodies:Record<string,any>[]=[];
 const fetcher=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  if(String(input).includes('cloudflare-dns.com'))return Response.json({Status:0,Answer:[{type:1,data:'93.184.216.34'}]});
  expect(String(input)).toBe('https://example.com/v1/messages');expect(init?.redirect).toBe('manual');
  expect(new Headers(init?.headers).get('x-api-key')).toBe(key);
  const body=JSON.parse(String(init?.body));bodies.push(body);return reply(body,bodies.length);
 });
 vi.stubGlobal('fetch',fetcher);return bodies;
}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe('Tencent native protocol adapter',()=>{
 it('preserves the original signed blocks for replay without persisting signatures or reasoning',async()=>{
  const bodies=mockNetwork((_,n)=>Response.json(answer(n===1?signed:[{type:'text',text:'OK'}]))),context:SignatureContext={};
  const first=await sampleAigSignature(run,key,probe('harvest'),context,events(),new AbortController().signal);
  const second=await sampleAigSignature(run,key,probe('replay'),context,events(),new AbortController().signal);
  expect(bodies).toHaveLength(2);expect(bodies[0].thinking).toEqual({type:'adaptive',display:'omitted'});
  expect(bodies[1].messages).toEqual([{role:'user',content:probe('harvest').prompt},{role:'assistant',content:signed},{role:'user',content:'Reply with exactly: OK'}]);
  expect(first.status).toBe('passed');expect(second.status).toBe('passed');
  expect(summarizeSignature([first,second])).toMatchObject({verdict:'native',score:100});
  const serialized=JSON.stringify([first,second]);for(const secret of [key,signature,'private reasoning fixture'])expect(serialized).not.toContain(secret);
 });
 it('retries only a failed replay and never resends the successful harvest',async()=>{
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  const bodies=mockNetwork((_,n)=>n===2?Response.json({error:'temporary'},{status:502}):Response.json(answer(n===1?signed:[{type:'text',text:'OK'}])));
  const context:SignatureContext={},ev=events();await sampleAigSignature(run,key,probe('harvest'),context,ev,new AbortController().signal);
  const replay=sampleAigSignature(run,key,probe('replay'),context,ev,new AbortController().signal);
  await vi.waitFor(()=>expect(bodies).toHaveLength(2));await vi.advanceTimersByTimeAsync(600);
  expect((await replay).passed).toBe(true);expect(bodies).toHaveLength(3);
  expect(bodies.filter(b=>b.thinking)).toHaveLength(1);expect(ev.attempt).toHaveBeenCalledWith(2,true,expect.any(String));
 });
 it('does not issue native requests on other protocols or replay without a signature',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const a=await sampleAigSignature({...run,protocol:'openai'},key,probe('harvest'),{},events(),new AbortController().signal);
  const b=await sampleAigSignature(run,key,probe('replay'),{},events(),new AbortController().signal);
  expect(a.skipped).toBe(true);expect(b.skipped).toBe(true);expect(fetcher).not.toHaveBeenCalled();
  expect(summarizeSignature([a,b])).toMatchObject({score:null,verdict:'unavailable'});
 });
 it('rejects key echoes and stops after exactly three attempts',async()=>{
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  const bodies=mockNetwork(()=>Response.json(answer([{type:'text',text:key}]))),context:SignatureContext={};
  const request=sampleAigSignature(run,key,probe('harvest'),context,events(),new AbortController().signal);
  await vi.waitFor(()=>expect(bodies).toHaveLength(1));await vi.advanceTimersByTimeAsync(600);
  await vi.waitFor(()=>expect(bodies).toHaveLength(2));await vi.advanceTimersByTimeAsync(1200);
  const result=await request;expect(bodies).toHaveLength(3);expect(result.status).toBe('error');expect(JSON.stringify(result)).not.toContain(key);expect(context).toEqual({});
 });
 it('cancels backoff before another request starts',async()=>{
  const controller=new AbortController(),request=vi.fn(async()=>{throw new Error('offline');}),ev=events();
  ev.attempt.mockImplementation((_,retrying)=>{if(retrying)controller.abort(new Error('user stopped'));});
  await expect(retryAig(probe('headers'),ev,controller.signal,request)).rejects.toThrow('user stopped');expect(request).toHaveBeenCalledTimes(1);
 });
 it('retains transport failures as unavailable and latency as one vote',()=>{
  const failed={...emptyResult(probe('harvest')),status:'error' as const};
  expect(summarizeSignature([failed]).score).toBeNull();
  const latencies=[1,2,3].map(i=>({...emptyResult(probe('latency:'+i)),status:'observed' as const,latencyMs:150,audit:{risk:0,checks:[]}}));
  expect(summarizeSignature(latencies).checks).toEqual([{name:'延迟特征',passed:true,detail:'平均 150 毫秒',weight:1}]);
 });
});
