import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../server/vendor/lm-detector/shared_detector.bin',async()=>({default:await (await import('node:fs/promises')).readFile(new URL('../server/vendor/lm-detector/shared_detector.bin',import.meta.url))}));
import { LocalDatabase, migrateLocal } from '../server/native/database';
import { NativeQueue } from '../server/native/queue';
import { createNativeApp } from '../server/native/app';
import { sampleJobWindow } from '../server/queue';
import type { JobInput, StoredJob } from '../server/jobs';
import { newJob } from '../server/jobs';
import { emptyResult } from '../server/aig/audit';
import { readAdminCredential, verifyAdminPassword } from '../server/admin-auth';
import samples from './fixtures/lm-haiku-outputs.json';
import gsm from '../server/vendor/gsm8k/questions.json';
import pamela from '../server/vendor/tencent-api-checker/pamela/config/prompts.json';
import { engineCounts } from '../server/engine-plan';

let local:LocalDatabase,queue:NativeQueue|undefined;
const secret='fixture-native-api-key-never-persist',password='fixture-native-admin-password';
beforeEach(async()=>{local=new LocalDatabase(':memory:');await migrateLocal(local,'drizzle');});
afterEach(async()=>{await queue?.close();queue=undefined;local.close();vi.unstubAllGlobals();});
const input=(mode:'quick'|'advanced'|'full'='quick',parallel=true):JobInput=>({id:crypto.randomUUID(),providerName:'Fixture',baseUrl:'https://fixture.example/v1',model:'gemini-3.8-flash',apiKey:secret,mode,parallel});
const submit=(q:NativeQueue,job:JobInput,owner='fixture')=>q.fetch(new Request('https://queue.internal/jobs',{method:'POST',body:JSON.stringify({input:job,owner})}));
const cancel=(q:NativeQueue,id:string,owner='fixture')=>q.fetch(new Request('https://queue.internal/cancel',{method:'POST',body:JSON.stringify({id,owner})}));
async function stored(id:string):Promise<StoredJob>{return JSON.parse((await local.binding.prepare('SELECT data FROM runs WHERE id=?').bind(id).first<{data:string}>())!.data);}
const finish=(job:StoredJob)=>{job.results=job.probes.map(p=>({...emptyResult(p),status:'error' as const,error:'fixture'}));job.completed=job.results.length;};

describe('native six-task scheduler',()=>{
  it.each([{mode:'quick' as const,limit:18},{mode:'advanced' as const,limit:30}])('keeps six real $mode jobs within their existing request limits',async({mode,limit})=>{
    let requests=0;
    vi.stubGlobal('fetch',async(url:string,init?:RequestInit)=>{
      if(String(url).includes('cloudflare-dns.com'))return Response.json({Status:0,Answer:[{type:1,data:'8.8.8.8'}]});
      requests++;
      return new Promise<Response>((_resolve,reject)=>init!.signal!.addEventListener('abort',()=>reject(init!.signal!.reason),{once:true}));
    });
    queue=new NativeQueue(local.binding);const jobs=Array.from({length:7},()=>input(mode));
    for(const job of jobs)await submit(queue,job);
    await expect.poll(()=>requests).toBe(limit);expect(queue.activeCount).toBe(6);
    expect((await stored(jobs[6].id)).queueState).toBe('queued');
    await queue.close();expect(requests).toBe(limit);
  });
  it('admits six tasks, queues the rest in FIFO order, and fills a released slot immediately',async()=>{
    const starts:string[]=[],release=new Map<string,()=>void>();
    queue=new NativeQueue(local.binding,async(job,_key,_lock,signal)=>{
      starts.push(job.id);await new Promise<void>(resolve=>{release.set(job.id,resolve);signal.addEventListener('abort',()=>resolve(),{once:true});});
      if(!signal.aborted)finish(job);
    });
    const jobs=Array.from({length:9},()=>input());
    for(const job of jobs)expect((await submit(queue,job)).status).toBe(202);
    await expect.poll(()=>starts.length).toBe(6);expect(queue.activeCount).toBe(6);
    expect((await stored(jobs[6].id)).queueState).toBe('queued');
    // Repeated request IDs are idempotent, including across concurrent submissions.
    expect((await submit(queue,jobs[0])).status).toBe(202);expect((await submit(queue,jobs[0],'other')).status).toBe(409);
    release.get(jobs[2].id)!();await expect.poll(()=>starts.length).toBe(7);
    expect(starts[6]).toBe(jobs[6].id);expect(queue.activeCount).toBe(6);
    expect((await cancel(queue,jobs[7].id,'other')).status).toBe(404);
    await cancel(queue,jobs[7].id);expect((await stored(jobs[7].id)).queueState).toBe('cancelled');
    await cancel(queue,jobs[0].id);await expect.poll(()=>starts.length).toBe(8);
    expect(starts[7]).toBe(jobs[8].id);expect(queue.activeCount).toBe(6);
    expect(JSON.stringify(local.sqlite.prepare('SELECT data FROM runs').all())).not.toContain(secret);
  });
  it('shuts down active and waiting tasks without replaying requests after restart',async()=>{
    const started:string[]=[];
    queue=new NativeQueue(local.binding,async(job,_k,_l,signal)=>{started.push(job.id);await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));});
    const jobs=Array.from({length:8},()=>input());for(const job of jobs)await submit(queue,job);
    await expect.poll(()=>started.length).toBe(6);await queue.close();
    expect(queue.activeCount).toBe(0);for(const job of jobs)expect((await stored(job.id)).status).toBe('cancelled');
    const replay=vi.fn();queue=new NativeQueue(local.binding,replay);await queue.recover();expect(replay).not.toHaveBeenCalled();
  });
  it.each([{mode:'advanced' as const,parallel:true},{mode:'full' as const,parallel:true},{mode:'advanced' as const,parallel:false}])('completes $mode / parallel=$parallel without the Workers quota and retries only the failed math question',async({mode,parallel})=>{
    let active=0,peak=0,calls=0,dns=0;
    const attempts=new Map<string,number>();
    vi.stubGlobal('fetch',async(url:string,init?:RequestInit)=>{
      if(String(url).includes('cloudflare-dns.com')){dns++;return Response.json({Status:0,Answer:[{type:1,data:'8.8.8.8'}]});}
      calls++;
      if(String(url).endsWith('/models'))return Response.json({data:[{id:'gemini-3.8-flash'}]});
      const body=JSON.parse(String(init?.body)),prompt=body.messages.at(-1).content;
      peak=Math.max(peak,++active);await new Promise(resolve=>setTimeout(resolve,2));active--;
      const attempt=(attempts.get(prompt)??0)+1;attempts.set(prompt,attempt);
      if(prompt===gsm[0].question&&attempt===1)return new Response(null,{status:502});
      const math=gsm.find(q=>q.question===prompt),task=pamela.tasks.find(t=>Object.values(t.prompts).includes(prompt));
      const lang=task?Object.entries(task.prompts).find(([,p])=>p===prompt)?.[0]:undefined;
      const text=body.max_tokens===undefined?samples[0]:math?'#### '+math.answer.split('####').at(-1)!.trim():task?.normalize_as==='integer'?'7':task?.normalize_as==='grapheme'?'a':task?.normalize_as==='binary'?({en:'heads',ru:'орёл',zh:'正面',ar:'صورة'} as Record<string,string>)[lang!]:'fixture observation';
      return Response.json({choices:[{message:{content:text},finish_reason:'stop'}],usage:{prompt_tokens:2,completion_tokens:1}});
    });
    const writes:string[]=[];
    const prepare=local.prepare.bind(local);
    vi.spyOn(local,'prepare').mockImplementation(sql=>{
      const statement=prepare(sql),bind=statement.bind.bind(statement);
      vi.spyOn(statement,'bind').mockImplementation((...values)=>{
        if (sql.includes('runs')) for(const value of values) if(typeof value==='string' && value.startsWith('{'))writes.push(value);
        return bind(...values);
      });
      return statement;
    });
    queue=new NativeQueue(local.binding,sampleJobWindow);const job=input(mode,parallel);await submit(queue,job);
    await expect.poll(async()=>(await stored(job.id)).status,{timeout:20000,interval:25}).toBe('completed');
    const run=await stored(job.id);
    expect(run.completed).toBe(engineCounts[mode]);expect(peak).toBe(parallel?5:1);
    expect(calls).toBe(engineCounts[mode]-(mode==='full'?7:0)+1);expect(dns).toBe(2);
    expect(run.aig?.intelligence).toMatchObject({graded:20,passed:20,score:100});
    expect(run.testResults?.find(item=>item.id==='intelligence')).toMatchObject({total:20,passed:20,attempts:21,retried:1,status:'passed'});
    expect(run.testResults).toHaveLength(mode==='full'?9:6);
    if(mode==='full')expect(run.testResults?.find(item=>item.id==='signature')).toMatchObject({status:'skipped',skipped:7,errors:0,attempts:0});
    expect(run.results).toEqual([]);
    expect(run.sampling).toBeUndefined();
    expect(run.probes).toBeUndefined();
    expect(writes.length).toBeGreaterThan(10);
    for (const snapshot of writes) {
      expect(snapshot).not.toContain('"response":');
      expect(snapshot).not.toContain('"prompt":');
      expect(snapshot).not.toContain(secret);
      expect(JSON.parse(snapshot).results).toEqual([]);
    }
  },25000);
});

describe('native database and existing API',()=>{
  it('serves a full summarized report without a cookie and keeps mutation endpoints protected',async()=>{
    const job=newJob(input());job.status='completed';job.queueState='completed';job.completed=3;
    job.baseUrl='https://fixture.example/relay/v1?token=private-query';
    job.results=job.probes.map(probe=>({...emptyResult(probe),status:'observed',response:'private-original-answer'}));
    await local.binding.prepare(`INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,data,created_at,updated_at)
      VALUES(?,'private-owner','Fixture','fixture','auto','quick','fixture','completed',?,?,?)`)
      .bind(job.id,JSON.stringify(job),job.createdAt,job.updatedAt).run();
    const runtime=createNativeApp(local,{APP_ENV:'production',APP_LAYOUT:'unified',APP_PROBE_URL:'https://probe.example.com',ADMIN_PASSWORD:password},{});
    queue=runtime.queue;
    const url='https://probe.example.com/api/runs/'+job.id;
    const response=await runtime.fetch(new Request(url,{headers:{origin:'https://probe.example.com'}}));
    expect(response.status).toBe(200);expect(response.headers.get('set-cookie')).toBeNull();
    const report=await response.json() as any;
    expect(report.testResults).toHaveLength(3);expect(report.results).toEqual([]);
    expect(report.baseUrl).toBe('https://fixture.example/relay');
    for(const secret of ['private-original-answer','private-owner','private-query'])expect(JSON.stringify(report)).not.toContain(secret);
    expect(local.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n).toBe(0);
    const denied=await runtime.fetch(new Request(url+'/cancel',{method:'POST',headers:{origin:'https://probe.example.com','content-type':'application/json'},body:'{}'}));
    expect(denied.status).toBe(404);
    expect((await runtime.fetch(new Request('https://probe.example.com/api/admin/overview',{headers:{origin:'https://probe.example.com'}}))).status).toBe(401);
  });
  it('rolls back an entire failed batch and preserves parameterized values',async()=>{
    await expect(local.binding.batch([local.binding.prepare('INSERT INTO settings VALUES(?,?)').bind('first','quoted \' value'),local.binding.prepare('INSERT INTO missing_table VALUES(1)')])).rejects.toThrow();
    expect(await local.binding.prepare('SELECT * FROM settings WHERE id=?').bind('first').first()).toBeNull();
  });
  it('retains authentication, CSRF, password changes and public API semantics on SQLite',async()=>{
    const runtime=createNativeApp(local,{APP_ENV:'production',APP_LAYOUT:'unified',APP_PROBE_URL:'https://probe.example.com',ADMIN_PASSWORD:password},{});
    queue=runtime.queue;
    let cookie='';
    async function request(path:string,body?:unknown,origin='https://probe.example.com'){
      const result=await runtime.fetch(new Request('https://probe.example.com'+path,{method:body?'POST':'GET',headers:{origin,cookie,'content-type':'application/json'},body:body?JSON.stringify(body):undefined}));
      if(result.headers.get('set-cookie'))cookie=result.headers.get('set-cookie')!.split(';')[0];
      return {status:result.status,body:await result.json() as any};
    }
    expect((await request('/api/admin/overview')).status).toBe(401);
    expect((await request('/api/admin/login',{password})).status).toBe(200);
    expect((await request('/api/admin/overview')).status).toBe(200);
    expect((await request('/api/admin/password',{currentPassword:password,newPassword:password+'-new',confirmPassword:password+'-new'},'https://evil.example')).status).toBe(403);
    expect((await request('/api/admin/password',{currentPassword:password,newPassword:password+'-new',confirmPassword:password+'-new'})).status).toBe(200);
    const credential=await readAdminCredential(local.binding);expect(await verifyAdminPassword(password+'-new',credential,password)).toBe(true);
    expect((await request('/api/admin/login',{password})).status).toBe(401);
    expect((await request('/api/admin/login',{password:password+'-new'})).status).toBe(200);
    expect((await request('/api/history')).body.records).toEqual([]);
    expect((await request('/api/leaderboard')).body.entries).toEqual([]);
    expect((await request('/healthz')).body).toMatchObject({maxActiveTasks:6,ok:true});
  });
});
