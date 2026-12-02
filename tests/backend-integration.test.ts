vi.mock('../server/vendor/lm-detector/shared_detector.bin',async()=>({default:await (await import('node:fs/promises')).readFile(new URL('../server/vendor/lm-detector/shared_detector.bin',import.meta.url))}));
import gsm from '../server/vendor/gsm8k/questions.json';
import pamela from '../server/vendor/tencent-api-checker/pamela/config/prompts.json';
import { automaticReviewStatements } from '../server/leaderboard';
import { assessDetection } from '../shared/assessment';
import { engineCounts, enginePlan } from '../server/engine-plan';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Miniflare, convertV4MiniflareOptions, Response as MFResponse } from 'miniflare';
import { build } from 'esbuild';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import samples from './fixtures/lm-haiku-outputs.json';
import type { Run } from '../shared/types';
import { createHash } from 'node:crypto';
import { generateChallenges } from '../server/vendor/lm-detector/core.mjs';
import bank from '../server/vendor/lm-detector/bank.json';
import { referenceFor } from '../shared/lm-identity';

const sampledPrompts = new Map<string,number>();
let simultaneous = 0, peak = 0;
let mf: Miniflare; let temp: string; let db: D1Database; let outbound = 0; let fixtureMode: 'normal' | 'echo' | 'redirect' | 'responses-only' | 'rate-limit' = 'normal';
const triedPaths: string[] = [];
const password='fixture-admin-password-at-least-16'; const apiKey='fixture-private-api-key-do-not-store';
const gatewaySecret='fixture-gateway-secret-with-at-least-32-characters';
const adminOrigin='https://admin.fixture.example';const rankOrigin='https://rank.fixture.example';
const sessions = new Map<string,string>();
async function request(user: string, path: string, body?: unknown, method?: string) {
  const surface=path==='/api/leaderboard'?'rank':user==='admin'||path.startsWith('/api/admin/')?'admin':'probe';
  const response=await mf.dispatchFetch(`http://localhost${path}`,{method:method || (body===undefined?'GET':'POST'),headers:{origin:surface==='admin'?adminOrigin:surface==='rank'?rankOrigin:'http://localhost',...(surface==='probe'?{}:{'x-mollyprobe-surface':surface,'x-mollyprobe-gateway-secret':gatewaySecret}),...(body===undefined?{}:{'content-type':'application/json'}),...(sessions.get(user)?{cookie:sessions.get(user)!}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const cookie=response.headers.get('set-cookie');if(cookie)sessions.set(user,cookie.split(';')[0]);
  return {status:response.status,data:await response.json() as any};
}
const connection={providerName:'Fixture relay',baseUrl:'https://fixture.example/v1',model:'google/gemini-3.8-flash',tier:'high'};
// Old browser-driven runs are still readable and resumable. Seed their persisted format
// directly so the normal submission API can exclusively create backend-queued work.
async function seedLegacyRun(user:string, input:{model:string; baseUrl:string; providerName?:string; tier:string}) {
  await request(user,'/api/session');
  const cookie=sessions.get(user)!.split('=')[1];
  const session=await db.prepare('SELECT owner_id FROM sessions WHERE id=?').bind(createHash('sha256').update(cookie).digest('hex')).first<{owner_id:string}>();
  const total = input.tier==='low' ? 1 : input.tier==='medium' ? 2 : 3;
  const stamp=new Date().toISOString();
  const probes=generateChallenges(total).map((c,i)=>({id:c.id,cellId:c.id,checker:'fingerprint',category:'consistency',name:'数字指纹 '+(i+1),prompt:c.prompt,parameters:{expected_count:c.expected_count},expected:'',enabled:true}));
  const id=crypto.randomUUID(), suiteVersion='ikaleio/lm-detector@'+bank.commit.slice(0,12)+':'+input.tier;
  const claimedModel = input.model === 'private-alias' ? undefined : input.model.includes('claude') ? 'claude-haiku-4.5' : 'gemini-3.8-flash';
  const data={...input,id,providerName:input.providerName || new URL(input.baseUrl).hostname,claimedModel,packageId:'ikaleio/lm-detector',total,probes,protocol:'auto',suite:'standard',suiteVersion,status:'ready',reviewStatus:'private',completed:0,results:[],createdAt:stamp,updatedAt:stamp};
  await db.prepare('INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(id,session!.owner_id,data.providerName,input.model,'auto','standard',suiteVersion,'ready',JSON.stringify(data),stamp,stamp).run();
  return {status:201,data};
}
async function completeRun(user:string):Promise<Run>{
  let r: {status:number;data:any}=await seedLegacyRun(user,connection);expect(r.status).toBe(201);
  for(let i=0;i<r.data.total; i++){ const next=await request(user,`/api/runs/${r.data.id}/step`,{apiKey});expect(next.status,JSON.stringify(next.data)).toBe(200);r=next; }
  return r.data;
}
beforeAll(async()=>{
  temp=await mkdtemp(join(tmpdir(),'molly-backend-test-'));
  const bundle=await build({entryPoints:['tests/fixtures/quota-worker.ts'],bundle:true,write:false,format:'esm',loader:{'.bin':'binary'},platform:'browser',external:['node:*'],target:'es2022',charset:'utf8'});
  mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-11-28',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],durableObjects:{JOB_QUEUE:'ProbeQueue'},bindings:{APP_ENV:'development',APP_SURFACE:'probe',APP_ADMIN_URL:adminOrigin,APP_RANK_URL:rankOrigin,SURFACE_GATEWAY_SECRET:gatewaySecret,ADMIN_PASSWORD:password},outboundService:async(req:any)=>{
    const url=new URL(req.url);
    if(url.hostname==='cloudflare-dns.com')return new MFResponse(JSON.stringify({Status:0,Answer:[{type:1,data:'8.8.8.8'}]}));
    if(url.hostname!=='fixture.example')throw new Error('Unexpected external fetch');
    triedPaths.push(url.pathname);
    if(url.pathname.endsWith('/models')) {
      if(url.pathname.startsWith('/complete/'))outbound++;
      if (fixtureMode === 'responses-only' && req.headers.get('x-api-key') !== apiKey) return new MFResponse(null, {status:401});
      return new MFResponse(JSON.stringify({data:[{id:'alias-gpt'},{id:'alias-gpt'}]}), {headers:{'content-type':'application/json'}});
    }
    outbound++;
    if (fixtureMode === 'rate-limit') return new MFResponse(null, {status:429});
    if (fixtureMode === 'responses-only') {
      if (url.pathname !== '/v1/responses') return new MFResponse(null, {status:404});
      const body = await req.json();
      if (!body.input || req.headers.get('authorization') !== 'Bearer ' + apiKey) throw new Error('Wrong Responses payload');
      return new MFResponse(JSON.stringify({status:'completed',model:body.model,output:[{type:'message',content:[{type:'output_text',text:samples[0]}]}],usage:{input_tokens:9,output_tokens:123}}), {headers:{'content-type':'application/json'}});
    }
    if(fixtureMode==='redirect')return new MFResponse(null,{status:302,headers:{location:'https://127.0.0.1/private'}});
    const body=await req.json();
    if(url.pathname.startsWith('/complete/')) {
      const messages=body.messages??body.input;
      const content=messages.at(-1).content;
      const prompt=typeof content==='string'?content:content.find((c:any)=>c.type==='text'||c.type==='input_text')?.text??'';
      const count=(sampledPrompts.get(prompt)??0)+1;sampledPrompts.set(prompt,count);
      const timed=url.pathname.startsWith('/complete/timed/');
      if(timed){peak=Math.max(peak,++simultaneous);await new Promise(resolve=>setTimeout(resolve,15));}
      if(prompt===gsm[0].question&&count===1){
        if(timed)simultaneous--;
        return new MFResponse(null,{status:502});
      }
      const math=gsm.find(q=>q.question===prompt),task=pamela.tasks.find(t=>Object.values(t.prompts).includes(prompt));
      const lang=task?Object.entries(task.prompts).find(([,p])=>p===prompt)?.[0]:undefined;
      const answer=body.max_tokens===undefined&&body.max_output_tokens===undefined?samples[0]:math?'#### '+math.answer.split('####').at(-1)!.trim():
        task?.normalize_as==='integer'?'7':task?.normalize_as==='grapheme'?'a':task?.normalize_as==='binary'?({en:'heads',ru:'орёл',zh:'正面',ar:'صورة'} as Record<string,string>)[lang!]:'fixture observation';
      if(timed){
        const text=body.stream?'data: '+JSON.stringify({choices:[{index:0,delta:{content:answer}}]})+'\n\ndata: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n':JSON.stringify({choices:[{message:{content:answer},finish_reason:'stop'}],usage:{prompt_tokens:2,completion_tokens:1}});
        async function* stream(){
          try {
            yield new TextEncoder().encode(text.slice(0,8));
            await new Promise(resolve=>setTimeout(resolve,30+prompt.length%5*10));
            yield new TextEncoder().encode(text.slice(8));
          } finally {simultaneous--;}
        }
        return new MFResponse(stream(),{headers:{'content-type':body.stream?'text/event-stream':'application/json','x-cache':'MISS'}});
      }
      if(!body.stream)return new MFResponse(JSON.stringify({choices:[{message:{content:answer},finish_reason:'stop'}],usage:{prompt_tokens:2,completion_tokens:1}}),{headers:{'content-type':'application/json','x-cache':'MISS'}});
      return new MFResponse('data: '+JSON.stringify({choices:[{index:0,delta:{content:answer}}]})+'\n\ndata: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
    }
    if(body.temperature!==undefined || body.reasoning_effort!==undefined || body.stream!==true)throw new Error('Invalid fingerprint protocol');
    if (url.pathname.startsWith('/pause/')) {
      const prompt=body.messages[0].content as string;
      sampledPrompts.set(prompt,(sampledPrompts.get(prompt)??0)+1);
      const first=prompt===sampledPrompts.keys().next().value;
      const frame=(content:string)=>new TextEncoder().encode('data: '+JSON.stringify({choices:[{index:0,delta:{content}}]})+'\n\n');
      async function* stream(){
        yield frame(first?samples[0]:'12, 34, ');
        if(!first)await new Promise(resolve=>setTimeout(resolve,4000));
        yield new TextEncoder().encode('data: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
      }
      return new MFResponse(stream(),{headers:{'content-type':'text/event-stream'}});
    }
    if (url.pathname.startsWith('/timed/')) {
      const prompt = body.messages[0].content as string;
      const number = (sampledPrompts.get(prompt) ?? 0) + 1;
      sampledPrompts.set(prompt,number);
      peak = Math.max(peak,++simultaneous);
      await new Promise(r=>setTimeout(r,110));
      if (prompt === sampledPrompts.keys().next().value && number < 3) {
        simultaneous--;
        return new MFResponse(null,{status:502});
      }
      // A split integer, then more digits than requested and no finish frame.
      // Relaxed mode must accept the capped answer and the progress API must see the partial frame.
      const frame = (content:string) => new TextEncoder().encode('data: ' + JSON.stringify({choices:[{index:0,delta:{content}}]}) + '\n\n');
      async function* stream() {
        yield frame('12, 34, 5');
        await new Promise(resolve=>setTimeout(resolve,850));
        simultaneous--;
        yield frame('6, ' + '37, '.repeat(400));
      }
      return new MFResponse(stream(),{headers:{'content-type':'text/event-stream'}});
    }
    if (url.pathname.startsWith('/budget/')) {
      const prompt = (body.messages ?? body.input)[0].content;
      sampledPrompts.set(prompt,(sampledPrompts.get(prompt) ?? 0) + 1);
      if (prompt === sampledPrompts.keys().next().value) {
        return new MFResponse(null,{status:url.pathname.endsWith('chat/completions') ? 404 : 502});
      }
    }
    await new Promise(r=>setTimeout(r,5));

    let answer=fixtureMode==='echo'?apiKey:samples[outbound % samples.length];
    if (url.pathname.startsWith('/relay/')) {
      const prompt = body.messages?.[0]?.content;
      if (prompt.startsWith('A train leaves')) answer = 'They meet at 11:36 AM.';
      if (prompt.startsWith('Return ONLY a valid JSON')) answer = '{"product":"Notebook","price_usd":999,"in_stock":true,"tags":["pc","portable","new"]}';
      if (prompt.startsWith('Please output the following')) answer = 'annotated instead of literal output';
      if (prompt.startsWith('Reply with ONLY the exact text')) answer = prompt.split('\n\n').at(-1);
      if (prompt.startsWith('Answer this true-or-false')) answer = 'True.';
    }
    const events=[{model:body.model,choices:[{index:0,delta:{content:answer}}]},{choices:[{index:0,delta:{},finish_reason:'stop'}]},{choices:[],usage:{prompt_tokens:12,completion_tokens:2}},'[DONE]'];
    return new MFResponse(events.map(v=>`data: ${typeof v==='string'?v:JSON.stringify(v)}\n\n`).join(''),{headers:{'content-type':'text/event-stream'}});
  }}));
  db=await mf.getD1Database('DB') as unknown as D1Database;
  const schema=(await Promise.all((await readdir('drizzle')).filter(n=>n.endsWith('.sql')).sort().map(name=>readFile('drizzle/'+name,'utf8')))).join('\n--> statement-breakpoint\n');
  for(const stmt of schema.split('--> statement-breakpoint'))if(stmt.trim())await db.prepare(stmt).run();
},30000);
afterAll(async()=>{await mf?.dispose();if(temp)await rm(temp,{recursive:true,force:true});});

describe('D1-backed public reports and protected administrator workflow',()=>{
  it('uses a secure guest cookie, protects mutations and ignores spoofed identity headers',async()=>{
    const response=await mf.dispatchFetch('https://localhost/api/session');
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');expect(response.headers.get('set-cookie')).toContain('Secure');expect(response.headers.get('set-cookie')).toContain('SameSite=Strict');
    const result=await mf.dispatchFetch('http://localhost/api/session',{headers:{'oai-authenticated-user-id':'forged-owner'}});expect((await result.json() as any).identity).toBe('guest');
    const csrf=await mf.dispatchFetch('http://localhost/api/runs',{method:'POST',headers:{origin:'https://attacker.example','content-type':'application/json'},body:JSON.stringify(connection)});expect(csrf.status).toBe(403);
    expect((await request('stranger','/api/admin/overview')).status).toBe(401);
  });
  it('rejects direct and forged cross-surface administration before session creation',async()=>{
    const before=(await db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{n:number}>())!.n;
    const direct=await mf.dispatchFetch('http://localhost/api/admin/login',{method:'POST',headers:{origin:'http://localhost','content-type':'application/json'},body:JSON.stringify({password})});expect(direct.status).toBe(403);
    const spoof=await mf.dispatchFetch('http://localhost/api/application',{headers:{'x-mollyprobe-surface':'admin','x-mollyprobe-gateway-secret':'forged',origin:adminOrigin}});expect(spoof.status).toBe(403);
    const wrongOrigin=await mf.dispatchFetch('http://localhost/api/application',{headers:{'x-mollyprobe-surface':'admin','x-mollyprobe-gateway-secret':gatewaySecret,origin:rankOrigin}});expect(wrongOrigin.status).toBe(403);
    expect((await db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{n:number}>())!.n).toBe(before);
  });
  it('keeps rank reads free of sessions and rejects keys, histories and logins',async()=>{
    const before=(await db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{n:number}>())!.n;const start=outbound;
    const headers={'x-mollyprobe-surface':'rank','x-mollyprobe-gateway-secret':gatewaySecret,origin:rankOrigin};
    for(const path of ['/api/application','/api/config','/api/packages','/api/leaderboard']){
      const response=await mf.dispatchFetch(`http://localhost${path}`,{headers});expect(response.status).toBe(200);expect(response.headers.get('set-cookie')).toBeNull();
      if(path==='/api/application')expect((await response.json() as any).surface).toBe('rank');
    }
    for(const path of ['/api/session','/api/runs','/api/admin/overview'])expect((await mf.dispatchFetch(`http://localhost${path}`,{headers})).status).toBe(403);
    expect((await mf.dispatchFetch('http://localhost/api/models',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({apiKey})})).status).toBe(403);
    expect(outbound).toBe(start);expect((await db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{n:number}>())!.n).toBe(before);
  });
  it('maps only the old default site name while preserving customized names',async()=>{
    await db.prepare("INSERT INTO settings(id,value) VALUES('site',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").bind(JSON.stringify({siteName:'茉莉鉴模型',announcement:'retained'})).run();
    expect((await request('alice','/api/config')).data).toMatchObject({siteName:'MollyProbe',announcement:'retained'});
    await db.prepare("UPDATE settings SET value=? WHERE id='site'").bind(JSON.stringify({siteName:'My Custom Probe',announcement:''})).run();
    expect((await request('alice','/api/config')).data.siteName).toBe('My Custom Probe');
    await db.prepare("DELETE FROM settings WHERE id='site'").run();
  });
  it('publishes reports while keeping another visitor from modifying a run',async()=>{
    const run=await seedLegacyRun('alice',connection);expect(run.status).toBe(201);
    expect((await request('bob',`/api/runs/${run.data.id}`)).status).toBe(200);
    expect((await request('bob',`/api/runs/${run.data.id}/step`,{apiKey})).status).toBe(404);
    expect((await request('alice',`/api/runs/${run.data.id}/submit`,{})).status).toBe(422);
  });
  it('discovers models with alternate authentication, resolves a named model and reuses its working protocol', async () => {
    fixtureMode = 'responses-only';
    try {
      const models = await request('negotiation', '/api/models', {baseUrl:connection.baseUrl, apiKey});
      expect(models.data.models).toEqual(['alias-gpt']);
      expect(triedPaths.slice(-2)).toEqual(['/v1/models', '/v1/models']);
      const created = await seedLegacyRun('negotiation',{
        baseUrl:connection.baseUrl, model:'fixture/claude-haiku-4-5', tier:'medium',
      });
      expect(created.data).toMatchObject({providerName:'fixture.example', claimedModel:'claude-haiku-4.5', protocol:'auto'});
      const step = '/api/runs/' + created.data.id + '/step';
      const start = triedPaths.length;
      const first = await request('negotiation', step, {apiKey});
      expect(first.data.testResults[0]).toMatchObject({status:'observed',completed:1});
      expect(first.data).toMatchObject({inputTokens:9,outputTokens:123,results:[]});
      expect(first.data.protocol).toBe('responses');
      expect(triedPaths.slice(start)).toEqual(['/v1/messages','/v1/chat/completions','/v1/responses']);
      const second = await request('negotiation', step, {apiKey});
      expect(triedPaths.slice(start + 3)).toEqual(['/v1/responses']);
      expect(second.data.fingerprint).toMatchObject({valid_samples:2,verdict:'insufficient',matches:{}});
      expect(second.data.fingerprint.ranking.length).toBeGreaterThan(0);
    } finally {
      fixtureMode = 'normal';
    }
  });
  it('compares merged Ikaleio identities in saved reports, progress, history and review', async () => {
    const model = 'openai/gpt-6.1-sol-20260929';
    expect(referenceFor(model)).toBe('gpt-6-astra');
    expect(referenceFor('gpt-6-astra/6.1-sol')).toBe('gpt-6-astra');
    expect(referenceFor('gpt-6-sol')).toBe('gpt-6-sol');
    expect(referenceFor('another-6.1-sol')).toBeUndefined();
    const {data:run} = await seedLegacyRun('merged', {...connection, model});
    const fingerprint = {model:'gpt-6-astra', claimed_model:null, matches:{'gpt-6-astra':.983,'gpt-6-sol':.017},
      valid_samples:3, planned_samples:3, verdict:'insufficient', quality_status:'insufficient', reasons:[]};
    const saved = {...run, claimedModel:undefined, status:'completed', queueState:'completed', completed:3, fingerprint,
      results:samples.map(() => ({status:'observed'}))};
    await db.prepare("UPDATE runs SET status='completed', data=? WHERE id=?").bind(JSON.stringify(saved),run.id).run();
    const path = '/api/runs/'+run.id;
    const report = (await request('merged',path)).data;
    expect(report).toMatchObject({claimedModel:'gpt-6-astra',consistencyScore:98.3,
      fingerprint:{verdict:'match',claimed_model:'gpt-6-astra',quality_status:'sufficient'}});
    expect((await request('merged',path+'?view=progress')).data.fingerprint.verdict).toBe('match');
    const history = (await request('other','/api/history')).data.records;
    expect(history.find((r:any) => r.id === run.id).result).toBe('match');
    expect((await request('merged',path+'/submit',{})).status).toBe(422);
    expect((await request('merged',path)).data.results).toEqual([]);
    expect((await db.prepare('SELECT data FROM runs WHERE id=?').bind(run.id).first<{data:string}>())?.data).toBe(JSON.stringify(saved));
  });
  it.each([
    ['match', 'candidate', 3, 'completed', 'match'],
    ['mismatch', 'candidate', 3, 'completed', 'mismatch'],
    ['insufficient', 'candidate', 2, 'completed', 'suspected'],
    ['insufficient', null, 0, 'completed', 'insufficient'],
    ['insufficient', 'candidate', 1, 'failed', 'insufficient'],
  ])('exposes the history outcome for %s with %s and %s valid samples (%s)', async (verdict,candidate,valid,state,result) => {
    const {data:run} = await seedLegacyRun('history-states', {...connection,model:'private-alias'});
    const saved = {...run,status:'completed',queueState:state,fingerprint:{verdict,model:candidate,valid_samples:valid}};
    await db.prepare("UPDATE runs SET status='completed',data=? WHERE id=?").bind(JSON.stringify(saved),run.id).run();
    const entries = (await request('history-reader','/api/history')).data.records;
    expect(entries.find((entry:any)=>entry.id===run.id)).toMatchObject({result,state,own:false});
    expect((await request('history-reader','/api/runs/'+run.id)).status).toBe(200);
  });
  it('accepts a manual alias and stops on a rate limit without switching protocol', async () => {
    fixtureMode = 'rate-limit';
    try {
      const created = await seedLegacyRun('alias',{baseUrl:connection.baseUrl, model:'private-alias', tier:'low'});
      expect(created.status).toBe(201);
      expect(created.data.claimedModel).toBeUndefined();
      const start = outbound;
      const step = await request('alias', '/api/runs/' + created.data.id + '/step', {apiKey});
      expect(step.data.testResults[0]).toMatchObject({status:'error',errors:1});
      expect(step.data.results).toEqual([]);
      expect(outbound - start).toBe(1);
    } finally {
      fixtureMode = 'normal';
    }
  });
  it('guards the same-origin admin API and keeps the public browsing session distinct', async () => {
    const origin = 'http://probe.localhost:5173';
    const guest = await mf.dispatchFetch(origin + '/api/session');
    const guestCookie = guest.headers.get('set-cookie')!.split(';')[0];
    const admin = await mf.dispatchFetch(origin + '/api/admin/overview', {headers:{cookie:guestCookie}});
    expect(admin.status).toBe(401);
    const login = await mf.dispatchFetch(origin + '/api/admin/login', {method:'POST',headers:{origin,cookie:guestCookie,'content-type':'application/json'},body:JSON.stringify({password})});
    expect(login.status).toBe(200);
    const adminCookie = login.headers.get('set-cookie')!.split(';')[0];
    expect(adminCookie.split('=')[0]).not.toBe(guestCookie.split('=')[0]);
    const headers = {cookie:[guestCookie,adminCookie].join('; ')};
    expect((await (await mf.dispatchFetch(origin + '/api/admin/session', {headers})).json() as any).isAdmin).toBe(true);
    expect((await (await mf.dispatchFetch(origin + '/api/session', {headers})).json() as any).isAdmin).toBe(false);
  });
  it('locks concurrent sampling and never stores the provided API credential',async()=>{
    const created=await seedLegacyRun('alice',connection); const id=created.data.id;
    const start=outbound;
    const pair=await Promise.all([request('alice',`/api/runs/${id}/step`,{apiKey}),request('alice',`/api/runs/${id}/step`,{apiKey})]);
    expect(pair.map(r=>r.status).sort(),JSON.stringify(pair)).toEqual([200,409]);expect(outbound-start).toBe(1);
    const run=(await request('alice',`/api/runs/${id}`)).data;expect(run.completed).toBe(1);expect(run.testResults[0].status).toBe('observed');expect(run.capabilityScore).toBeNull();
    const row=await db.prepare('SELECT data FROM runs WHERE id=?').bind(id).first<{data:string}>();expect(row?.data).not.toContain(apiKey);
    const cancelled=await request('alice',`/api/runs/${id}/cancel`,{});expect(cancelled.data.status).toBe('cancelled');
  });
  it('automatically ranks valid results and allows administrator withdrawal',async()=>{
    await db.prepare('DELETE FROM ranking_receipts').run();
    expect((await request('admin','/api/admin/login',{password:'wrong'})).status).toBe(401);
    expect((await request('admin','/api/admin/login',{password})).status).toBe(200);
    const foreign=(await seedLegacyRun('alice',connection)).data;
    expect((await request('admin',`/api/runs/${foreign.id}`)).status).toBe(403);
    expect((await request('admin',`/api/runs/${foreign.id}/step`,{apiKey})).status).toBe(403);
    expect((await request('admin',`/api/runs/${foreign.id}/cancel`,{})).status).toBe(403);
    expect((await request('admin',`/api/runs/${foreign.id}/submit`,{})).status).toBe(403);
    for(let i=0;i<3;i++){
      const run=await completeRun('alice');expect(run.total).toBe(3);expect(run.status).toBe('completed');expect(run.fingerprint?.valid_samples).toBe(3);expect(run.capabilityScore).toBeNull();expect(run.inputTokens).toBe(36);
      expect((await request('admin',`/api/admin/runs/${run.id}/review`,{decision:'approve',note:'not submitted'})).status).toBe(422);
      expect((await request('alice',`/api/runs/${run.id}/submit`,{})).status).toBe(422);
      expect(run.reviewStatus).toBe('private');
      expect((await request('bob','/api/leaderboard')).data.entries).toHaveLength(i?1:0);
      // Admission fixture: a completed engine report with independently measured dimensions.
      run.mode='advanced';run.packageId='Tencent/AI-Infra-Guard/api_checker';run.suiteVersion='aig-fixture';
      run.fingerprint={...run.fingerprint!,verdict:'match',model:run.model,claimed_model:run.model};
      run.aig={identityStatus:'match',intelligence:{passed:18,total:20,graded:20,status:'pass'}} as Run['aig'];
      run.assessment=assessDetection(run);
      await db.prepare('UPDATE runs SET data=? WHERE id=?').bind(JSON.stringify(run),run.id).run();
      await db.batch(automaticReviewStatements(db,run));
      const board=(await request('bob','/api/leaderboard')).data;expect(board.entries).toHaveLength(1);expect(board.entries[0].samples).toBe(1);expect(board.minSamples).toBe(1);
      expect(board.entries[0]).toMatchObject({siteUrl:'https://fixture.example',fingerprintPassRate:100,intelligencePassRate:100});
      expect(JSON.stringify(board)).not.toContain('/v1');expect(JSON.stringify(board)).not.toContain('results');expect(JSON.stringify(board)).not.toContain(apiKey);
      if(i===2){expect((await request('admin',`/api/admin/runs/${run.id}/review`,{decision:'reject',note:'withdrawn'})).status).toBe(200);expect((await request('bob','/api/leaderboard')).data.entries[0].samples).toBe(1);}
    }
  },30000);
  it('never treats an administrator cookie as admin authority on the probe origin',async()=>{
    const response=await mf.dispatchFetch('http://localhost/api/session',{headers:{cookie:sessions.get('admin')!,origin:'http://localhost'}});
    expect(response.status).toBe(200);expect((await response.json() as any).isAdmin).toBe(false);
    const own=(await request('alice','/api/runs')).data.runs[0];
    const privateRead=await mf.dispatchFetch(`http://localhost/api/runs/${own.id}`,{headers:{cookie:sessions.get('admin')!,origin:'http://localhost'}});expect(privateRead.status).toBe(200);
    const foreignWrite=await request('bob',`/api/runs/${own.id}/cancel`,{});expect(foreignWrite.status).toBe(404);
  });
  it('does not follow upstream redirects or persist a credential echo',async()=>{
    for(const mode of ['redirect','echo'] as const){
      fixtureMode=mode;const run=(await seedLegacyRun('alice',connection)).data;const start=outbound;
      const result=await request('alice',`/api/runs/${run.id}/step`,{apiKey});
      expect(result.status).toBe(200);expect(result.data.testResults[0].status).toBe('error');expect(result.data.fingerprint.valid_samples).toBe(0);expect(outbound-start).toBe(1);
      const row=await db.prepare('SELECT data FROM runs WHERE id=?').bind(run.id).first<{data:string}>();expect(row?.data).not.toContain(apiKey);
    }
    fixtureMode='normal';
  });
  it('recovers an expired lease as unknown without another paid request',async()=>{
    const run=(await seedLegacyRun('alice',connection)).data;
    await db.prepare('UPDATE runs SET lock_token=?,lock_at=? WHERE id=?').bind('expired-lease',Date.now()-700000,run.id).run();
    const start=outbound;const result=await request('alice',`/api/runs/${run.id}/step`,{apiKey});
    expect(result.status).toBe(200);expect(result.data.testResults[0]).toMatchObject({status:'error',errors:1});expect(result.data.completed).toBe(1);expect(result.data.locked).toBe(false);expect(outbound).toBe(start);
  });
  it('checks a stored package version before making any paid request',async()=>{
    const run=(await seedLegacyRun('alice',connection)).data;
    const row=await db.prepare('SELECT data FROM runs WHERE id=?').bind(run.id).first<{data:string}>();const stored=JSON.parse(row!.data);stored.suiteVersion='retired-package-version';
    await db.prepare('UPDATE runs SET data=? WHERE id=?').bind(JSON.stringify(stored),run.id).run();
    const start=outbound;const result=await request('alice',`/api/runs/${run.id}/step`,{apiKey});expect(result.status).toBe(422);expect(outbound).toBe(start);
  });
  it('runs FIFO jobs after submission and publishes project summaries without raw reports',async()=>{
    const submit=(user:string,id:string,mode:'quick'|'advanced')=>request(user,mode === 'advanced' ? '/api/runs' : '/api/jobs',{...connection,baseUrl:mode==='quick'?'https://fixture.example/relay/v1':'https://fixture.example/complete/v1',id,apiKey,mode});
    const first=crypto.randomUUID(), second=crypto.randomUUID();
    const start=outbound;
    expect((await submit('queued-a',first,'quick')).status).toBe(202);
    expect((await submit('queued-b',second,'advanced')).status).toBe(202);
    expect((await submit('queued-a',first,'quick')).status).toBe(202);
    const queued=(await request('queued-b','/api/history')).data.records;
    expect(queued.find((e:any)=>e.id===first)).toMatchObject({address:'https://fixture.example/relay',model:connection.model,own:false});
    expect(queued.find((e:any)=>e.id===second).own).toBe(true);
    expect((await request('queued-b','/api/runs/'+first)).status).toBe(200);
    expect((await request('queued-b','/api/runs/'+second+'/step',{apiKey})).status).toBe(409);
    // No browser-driven step or poll is needed to process the queue.
    await expect.poll(async()=>(await db.prepare('SELECT status FROM runs WHERE id=?').bind(second).first<{status:string}>())?.status,{timeout:25000,interval:100}).toBe('completed');
    const quick=(await request('queued-a','/api/runs/'+first)).data;
    const progressUrl = '/api/runs/' + first + '?view=progress';
    const progress = await request('queued-a',progressUrl);
    expect(progress.data).toMatchObject({parallel:true,testResults:quick.testResults,model:quick.model,completed:3,completedAt:quick.completedAt,total:3,queueState:'completed',fingerprint:{verdict:quick.fingerprint.verdict,model:quick.fingerprint.model,claimed_model:quick.claimedModel,valid_samples:quick.fingerprint.valid_samples}});
    expect((await request('queued-b',progressUrl)).status).toBe(200);
    const full=(await request('queued-b','/api/runs/'+second)).data;
    expect(quick).toMatchObject({reviewStatus:'private',queueState:'completed',completed:3,total:3,claimedModel:'gemini-3.8-flash'});
    expect(full).toMatchObject({reviewStatus:'approved',assessment:{intelligence:'pass'},queueState:'completed',completed:engineCounts.advanced,total:engineCounts.advanced,packageId:'Tencent/AI-Infra-Guard/api_checker'});
    expect(quick.completedAt <= full.completedAt).toBe(true);
    expect(full.results).toEqual([]);expect(full.testResults).toHaveLength(6);
    expect(outbound-start).toBe(3+engineCounts.advanced+1);
    const feed=(await request('stranger','/api/history')).data.records;
    expect(feed.find((e:any)=>e.id===first).result).toBe(quick.fingerprint.verdict === 'insufficient' ? 'suspected' : quick.fingerprint.verdict);
    expect(JSON.stringify(feed)).not.toContain(apiKey);
    expect(JSON.stringify(feed)).not.toContain('reportedModel');
    expect(feed.find((e:any)=>e.id===second).result).toBe(full.assessment.overall);
    expect((await request('queued-b','/api/runs/'+second+'?view=progress')).data.assessment).toEqual(full.assessment);
    expect((await db.prepare('SELECT data FROM runs WHERE id=?').bind(first).first<{data:string}>())?.data).not.toContain(apiKey);
  },35000);
  it('runs the complete public benchmark and retries only its failed math question',async()=>{
    sampledPrompts.clear();const id=crypto.randomUUID();const start=outbound;
    const modes=(await request('complete-user','/api/job-modes')).data;
    expect(modes).toMatchObject(engineCounts);
    expect((await request('complete-user','/api/jobs',{...connection,baseUrl:'https://fixture.example/complete/v1',id,apiKey,mode:'full'})).status).toBe(202);
    await expect.poll(async()=>(await db.prepare('SELECT status FROM runs WHERE id=?').bind(id).first<{status:string}>())?.status,{timeout:35000,interval:100}).toBe('completed');
    const run=(await request('complete-user','/api/runs/'+id)).data;
    expect(run).toMatchObject({mode:'full',completed:engineCounts.full,total:engineCounts.full,parallel:true});
    expect(outbound-start).toBe(engineCounts.full-7+1);
    expect(run.testResults.find((r:any)=>r.id==='intelligence')).toMatchObject({status:'passed',passed:20,attempts:21,retried:1});
    expect(run.aig.intelligence).toMatchObject({passed:20,graded:20,score:100});
    expect(JSON.stringify(run)).not.toContain(apiKey);
  },40000);
  it.each([
    {mode:'advanced' as const,parallel:true}, {mode:'full' as const,parallel:true},
    {mode:'advanced' as const,parallel:false}, {mode:'full' as const,parallel:false},
  ])('runs $mode with parallel=$parallel without losing results or replaying successes',async({mode,parallel})=>{
    sampledPrompts.clear();simultaneous=0;peak=0;
    const id=crypto.randomUUID(),user=`engine-${mode}-${parallel}`,start=outbound;
    expect((await request(user,'/api/jobs',{...connection,baseUrl:'https://fixture.example/complete/timed/v1',id,apiKey,mode,parallel})).status).toBe(202);
    await expect.poll(async()=>(await db.prepare('SELECT status FROM runs WHERE id=?').bind(id).first<{status:string}>())?.status,
      {timeout:90000,interval:100}).toBe('completed');
    const run=(await request(user,'/api/runs/'+id)).data;
    expect(peak).toBe(parallel?5:1);expect(simultaneous).toBe(0);
    expect(run).toMatchObject({parallel,completed:engineCounts[mode],total:engineCounts[mode]});
    expect(run.results).toEqual([]);
    expect(run.testResults).toHaveLength(mode==='full'?9:6);
    expect(run.testResults.reduce((sum:number,item:any)=>sum+item.completed,0)).toBe(run.total);
    expect(outbound-start).toBe(engineCounts[mode]-(mode==='full'?7:0)+1);
    expect(run.testResults.find((s:any)=>s.id==='intelligence')).toMatchObject({retried:1,attempts:21});
    expect(run.sampling).toBeUndefined();
    if(mode==='full')expect(run.testResults.find((r:any)=>r.id==='signature')).toMatchObject({status:'skipped',skipped:7});
  },100000);
  it.each([true,false])('dispatches quick samples with parallel=%s, streams counts, and retries only the failed challenge',async parallel => {
    sampledPrompts.clear(); peak=0; simultaneous=0;
    const user='timed-'+parallel, id=crypto.randomUUID();
    const baseUrl='https://fixture.example/timed/v1';
    expect((await request(user,'/api/jobs',{...connection,id,apiKey,baseUrl,parallel})).status).toBe(202);
    const progress=()=>request(user,'/api/runs/'+id+'?view=progress');
    await expect.poll(async()=>(await progress()).data.sampling.some((s:any)=>s.state==='receiving' && s.received===2),
      {timeout:8500,interval:50}).toBe(true);
    await expect.poll(async()=>(await progress()).data.queueState,{timeout:12000,interval:80}).toBe('completed');
    const run=(await request(user,'/api/runs/'+id)).data;
    expect(peak).toBe(parallel ? 3 : 1);
    expect([...sampledPrompts.values()].sort()).toEqual([1,1,3]);
    expect(run.testResults.map((s:any)=>s.attempts).sort()).toEqual([1,1,3]);
    expect(run.testResults.every((s:any)=>s.status==='observed' && s.completed===s.total)).toBe(true);
    expect(run.results).toEqual([]);
    expect(run.sampling).toBeUndefined();
    expect(JSON.stringify(run)).not.toContain('12, 34, 56, ');
  },18000);
  it.each([true,false])('pauses real queued and streaming jobs with parallel=%s, retaining only finished samples',async parallel=>{
    sampledPrompts.clear();
    const user='pause-'+parallel,id=crypto.randomUUID(),queued=crypto.randomUUID();
    const start=outbound;
    expect((await request(user,'/api/jobs',{...connection,id,apiKey,parallel,baseUrl:'https://fixture.example/pause/v1'})).status).toBe(202);
    const progress=()=>request(user,'/api/runs/'+id+'?view=progress');
    await expect.poll(async()=>{
      const run=(await progress()).data;
      return run.sampling[0].state==='done'&&run.sampling.some((s:any)=>s.state==='receiving');
    },{timeout:6000,interval:30}).toBe(true);
    expect((await request(user,'/api/jobs',{...connection,id:queued,apiKey})).status).toBe(202);
    expect((await request('foreign-pause','/api/runs/'+id+'/cancel',{})).status).toBe(404);
    expect((await request(user,'/api/runs/'+queued+'/cancel',{})).status).toBe(202);
    expect((await request(user,'/api/runs/'+id+'/cancel',{})).status).toBe(202);
    await expect.poll(async()=>(await progress()).data.queueState,{timeout:3000,interval:30}).toBe('cancelled');
    const run=(await request(user,'/api/runs/'+id)).data;
    expect(run).toMatchObject({status:'cancelled',completed:1,reviewStatus:'private'});
    expect(run.results).toEqual([]);
    expect(run.testResults.map((s:any)=>s.status)).toEqual(['observed','stopped','stopped']);
    expect((await request(user,'/api/runs/'+queued)).data).toMatchObject({queueState:'cancelled',completed:0});
    expect((await request(user,'/api/runs/'+id+'/cancel',{})).status).toBe(202);
    await new Promise(resolve=>setTimeout(resolve,700));
    expect(outbound-start).toBe(parallel?3:2);
    expect(JSON.stringify(run)).not.toContain(apiKey);
  },15000);
  it('does not retry a failed sample after pause interrupts its retry delay',async()=>{
    sampledPrompts.clear();const user='pause-retry',id=crypto.randomUUID();
    expect((await request(user,'/api/jobs',{...connection,id,apiKey,baseUrl:'https://fixture.example/budget/v1'})).status).toBe(202);
    await expect.poll(async()=>(await request(user,'/api/runs/'+id+'?view=progress')).data.sampling.some((s:any)=>s.state==='retrying'),{timeout:4000,interval:20}).toBe(true);
    const count=outbound;
    await request(user,'/api/runs/'+id+'/cancel',{});
    await expect.poll(async()=>(await request(user,'/api/runs/'+id)).data.queueState,{timeout:3000,interval:30}).toBe('cancelled');
    await new Promise(resolve=>setTimeout(resolve,700));
    expect(outbound).toBe(count);
  });
  it('includes protocol negotiation in the three-call budget and preserves successful siblings after exhaustion',async()=>{
    sampledPrompts.clear();
    const id=crypto.randomUUID(), user='budget';
    const start=triedPaths.length;
    expect((await request(user,'/api/jobs',{...connection,id,apiKey,baseUrl:'https://fixture.example/budget/v1'})).status).toBe(202);
    await expect.poll(async()=>(await request(user,'/api/runs/'+id+'?view=progress')).data.queueState,
      {timeout:8000,interval:100}).toBe('completed');
    const run=(await request(user,'/api/runs/'+id)).data;
    expect(run.parallel).toBe(true);
    expect([...sampledPrompts.values()].sort()).toEqual([1,1,3]);
    expect(triedPaths.slice(start).filter(path=>path.endsWith('/responses'))).toHaveLength(2);
    expect(run.testResults.filter((s:any)=>s.status==='observed')).toHaveLength(2);
    expect(run.testResults.find((s:any)=>s.status==='error').attempts).toBe(3);
    expect(run.fingerprint).toMatchObject({valid_samples:2,verdict:'insufficient'});
  },10000);
  it('settles an interrupted queued job without replaying the paid request and continues with the next job',async()=>{
    const prior=(await seedLegacyRun('interrupted',connection)).data;
    const stored=await db.prepare('SELECT data FROM runs WHERE id=?').bind(prior.id).first<{data:string}>();
    const data={...JSON.parse(stored!.data),mode:'quick',queueState:'running'};
    await db.prepare("UPDATE runs SET queue_mode='quick',status='running',lock_token='interrupted',data=? WHERE id=?").bind(JSON.stringify(data),prior.id).run();
    const second=crypto.randomUUID();
    const start=outbound;
    try {
      fixtureMode='rate-limit';
      expect((await request('interrupted','/api/jobs',{...connection,id:second,mode:'quick',apiKey})).status).toBe(202);
      await expect.poll(async()=>(await db.prepare('SELECT status FROM runs WHERE id=?').bind(second).first<{status:string}>())?.status,{timeout:10000,interval:50}).toBe('cancelled');
      expect((await request('interrupted','/api/runs/'+prior.id)).data).toMatchObject({queueState:'failed',completed:0});
      expect((await request('interrupted','/api/runs/'+second)).data.queueError).toContain('429');
      expect(outbound-start).toBe(9);
    } finally { fixtureMode='normal'; }
  });
  it('protects public benchmark calibration from administrator edits',async()=>{
    const packages=(await request('alice','/api/packages')).data.packages;expect(packages).toHaveLength(1);expect(packages[0]).toMatchObject({id:'ikaleio/lm-detector',tiers:{low:1,medium:2,high:3}});
    const probes=(await request('admin','/api/admin/probes')).data.probes;expect(probes.every((p:any)=>p.checker==='fingerprint')).toBe(true);
    expect((await request('admin',`/api/admin/probes/${encodeURIComponent(probes[0].id)}`,{prompt:'changed'},'PUT')).status).toBe(403);
    expect((await request('admin','/api/admin/baselines',{name:'invented'})).status).toBe(403);
    expect((await request('admin','/api/admin/config',{siteName:'Fixture Lens',announcement:'Local integration test'},'PUT')).status).toBe(200);
    expect((await request('alice','/api/config')).data.siteName).toBe('Fixture Lens');
    expect((await request('admin','/api/admin/logout',{})).data.isAdmin).toBe(false);
    expect((await request('admin','/api/admin/overview')).status).toBe(401);
  });
  it('physically evicts old records and keeps the most recent 150 in time order', async()=>{
    const base = (await seedLegacyRun('retention',connection)).data;
    const stamp = (n:number)=>new Date(Date.UTC(2060,0,1,0,0,n)).toISOString();
    for (let chunk=0;chunk<2;chunk++) {
      const statements=[];
      for(let i=chunk*90;i<Math.min(152,(chunk+1)*90);i++) {
        statements.push(db.prepare(`INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,data,created_at,updated_at)
          VALUES(?, 'retention', 'test','test','auto','quick','test','completed',?,?,?)`).bind('retention-'+i,JSON.stringify({...base,status:'completed'}),stamp(i),stamp(i)));
      }
      await db.batch(statements);
    }
    const entries=(await request('reader','/api/history')).data.records;
    expect(entries).toHaveLength(150);
    expect(entries[0].id).toBe('retention-151');
    expect(entries.at(-1).id).toBe('retention-2');
    expect(await db.prepare('SELECT COUNT(*) AS n FROM runs').first('n')).toBe(150);
    expect(await db.prepare("SELECT id FROM runs WHERE id='retention-1'").first()).toBeNull();
  });
});
