import { afterEach,describe,expect,it,vi } from 'vitest';
import { sampleSignature, type SignatureContext } from '../server/signature-check';
import { enginePlan } from '../server/engine-plan';
import { stageProgress } from '../src/lib/full-check-progress';
import { requestCounts } from '../server/leaderboard';
import type { Run } from '../shared/types';
const key='fixture-key';
const probes=enginePlan('full');
const collect=probes.find(p=>p.parameters?.signaturePhase==='collect')!;
const valid=probes.find(p=>p.id==='signature:valid')!;
const tampered=probes.find(p=>p.id==='signature:tampered')!;
const run={protocol:'anthropic',baseUrl:'https://fixture.example/v1',model:'claude-fixture'} as Run;
const events=()=>({attempt:vi.fn(),receiving:vi.fn()});
const message={content:[{type:'thinking',thinking:'private fixture thinking',signature:'opaque-fixture-signature'},{type:'text',text:'391'}],usage:{input_tokens:10,output_tokens:3}};
afterEach(()=>vi.unstubAllGlobals());
function mockGateway(reply:(body:any)=>Response|Promise<Response>){
 const calls:any[]=[];
 vi.stubGlobal('fetch',async(url:string,options?:RequestInit)=>{
  if(url.startsWith('https://cloudflare-dns.com'))return Response.json({Status:0,Answer:[{type:1,data:'8.8.8.8'}]});
  expect(url).toBe('https://fixture.example/v1/messages');expect(options?.redirect).toBe('manual');
  const body=JSON.parse(String(options?.body));calls.push(body);return reply(body);
 });return calls;
}
describe('native signature round-trip',()=>{
 it('runs a positive control and a tampered negative control, without persisting opaque data',async()=>{
  const calls=mockGateway(body=>body.messages.length===1||body.messages[1].content[0].signature===message.content[0].signature
   ?Response.json(message):Response.json({error:{message:'Invalid signature in thinking block'}},{status:400}));
  const context:SignatureContext={};
  const results=[];
  for(const p of [collect,valid,tampered])results.push(await sampleSignature(run,key,p,context,events()));
  expect(results.map(r=>r.status)).toEqual(['observed','passed','passed']);
  expect(calls).toHaveLength(3);expect(calls[1].max_tokens).toBeGreaterThan(calls[1].thinking.budget_tokens);
  expect(calls[1].messages[2].content).toBe(collect.prompt);
  expect(JSON.stringify(results)).not.toMatch(/opaque-fixture-signature|private fixture thinking|fixture-key/);
 });
 it('does not accept a gateway that ignores tampered signatures',async()=>{
  mockGateway(()=>Response.json(message));const context:SignatureContext={};
  await sampleSignature(run,key,collect,context,events());await sampleSignature(run,key,valid,context,events());
  expect(await sampleSignature(run,key,tampered,context,events())).toMatchObject({status:'failed',passed:false});
 });
 it('retries only the failed verification, retaining the successful collection',async()=>{
  let verification=0;
  const calls=mockGateway(body=>body.messages.length>1&&++verification===1?Response.json({error:{message:'unavailable'}},{status:503}):Response.json(message));
  const context:SignatureContext={};await sampleSignature(run,key,collect,context,events());
  const progress=events();const result=await sampleSignature(run,key,valid,context,progress);
  expect(result.status).toBe('passed');expect(calls.filter(b=>b.messages.length===1)).toHaveLength(1);expect(calls).toHaveLength(3);
  expect(progress.attempt.mock.calls.at(-1)?.[0]).toBe(2);
 });
 it('skips unsupported protocols or missing signatures without network calls or success-rate penalties',async()=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  const skipped=await sampleSignature({...run,protocol:'openai'},key,valid,{},events());
  expect(skipped).toMatchObject({status:'unknown',skipped:true});expect(fetch).not.toHaveBeenCalled();
  expect(requestCounts([{results:[skipped]}])).toEqual({attempts:0,successful:0});
  expect(stageProgress('signature',{model:'fixture',completed:2,total:2,completedAt:null,sampling:[valid,tampered].map(p=>({stage:p.stage,name:p.name,state:'skipped',attempt:0,received:0}))})).toEqual({status:'skipped',progress:1});
 });
 it('does not mistake unrelated 400 errors for signature rejection',async()=>{
  let n=0;mockGateway(()=>++n===1?Response.json({error:{message:'invalid max_tokens'}},{status:400}):Response.json(message));
  const context:SignatureContext={block:message.content[0] as any,prompt:collect.prompt,answer:'391',validAccepted:true};
  expect(await sampleSignature(run,key,tampered,context,events())).toMatchObject({status:'failed',passed:false});
 });
 it('honors cancellation without sending or replaying a request',async()=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);const controller=new AbortController();controller.abort();
  await expect(sampleSignature(run,key,collect,{},events(),controller.signal)).rejects.toBeDefined();
  expect(fetch).not.toHaveBeenCalled();
 });
});
