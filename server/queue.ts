import { sampleAigSignature, type SignatureContext } from './aig/signature';
import { AppError, createUrlValidationScope, rethrowSamplingLimit } from './security';
import { enginePackage } from './engine-plan';
import { evaluateAudit, evaluateGsm, sampleModels } from './aig/audit';
import { sampleLm } from './lm-provider';
import { newJob, pendingSamples, scoreJob, restoreJobMode, type JobInput, type StoredJob } from './jobs';

import type { ProbeResult } from '../shared/types';
import { automaticReviewStatements } from './leaderboard';
import { nextSampleBatch,runSampleWindow } from './sampling-plan';
import { compactReport } from '../shared/report-summary';

interface QueueEnv {DB:D1Database}
interface JobRow {id:string; data:string; owner_id:string; lock_token:string|null}

// One named Durable Object orders all users' jobs. Each alarm admits a bounded
// window of continuously refilled work (quick: 3, advanced/full: 5, serial: 1).
// Only the live queue holds credentials. Interrupted work is settled without replay.
export class ProbeQueue {
  private readonly keys = new Map<string,string>();
  private readonly jobs = new Map<string,StoredJob>();
  private readonly signatures = new Map<string,SignatureContext>();
  private active?: {job:StoredJob; controller:AbortController};
  constructor(private readonly ctx:DurableObjectState, private readonly env:QueueEnv) {}

  async fetch(request:Request) {
    if(new URL(request.url).pathname==='/cancel')return this.cancel(await request.json<{id:string;owner:string}>());
    const {input, owner} = await request.json<{input:JobInput; owner:string}>();
    return this.ctx.blockConcurrencyWhile(async () => {
      const existing = await this.env.DB.prepare('SELECT owner_id FROM runs WHERE id=?').bind(input.id).first<{owner_id:string}>();
      if (existing) return existing.owner_id === owner ? Response.json({id:input.id},{status:202}) : new Response(null,{status:409});
      const job = newJob(input);
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + 100);
      try {
        await this.env.DB.prepare(`INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,review_status,data,created_at,updated_at,queue_mode)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(job.id,owner,job.providerName,job.model,job.protocol,job.suite,job.suiteVersion,
          job.status,job.reviewStatus,JSON.stringify(compactReport(job)),job.createdAt,job.updatedAt,job.mode).run();
      } catch (error) {
        if (String(error).includes('queue full')) return Response.json({error:'队列已满，请稍后提交。'},{status:429});
        throw error;
      }
      this.keys.set(job.id,input.apiKey);
      this.jobs.set(job.id,job);
      return Response.json({id:job.id},{status:202});
    });
  }

  private stopJob(job:StoredJob) {
    for(const item of job.sampling??[])if(item.state!=='done'&&item.state!=='error'&&item.state!=='skipped')item.state='stopped';
    job.status='cancelled';job.queueState='cancelled';
    job.updatedAt=job.completedAt=new Date().toISOString();
    delete job.queueError;
  }

  private async cancel({id,owner}:{id:string;owner:string}) {
    return this.ctx.blockConcurrencyWhile(async()=>{
      const row=await this.env.DB.prepare('SELECT id,data,owner_id,lock_token FROM runs WHERE id=? AND owner_id=?').bind(id,owner).first<JobRow>();
      if(!row)return new Response(null,{status:404});
      const stored:StoredJob=this.jobs.get(id)??JSON.parse(row.data);
      if(stored.status==='completed'||stored.status==='cancelled')return Response.json({id});
      if(this.active?.job.id===id) {
        // Durable intent survives an eviction while the response streams unwind.
        await this.ctx.storage.put('stop:'+id,true);
        this.active.job.queueState='pausing';
        this.active.controller.abort();
      } else {
        this.stopJob(stored);
        await this.env.DB.prepare('UPDATE runs SET status=?,data=?,updated_at=?,lock_token=NULL,lock_at=NULL WHERE id=?')
          .bind(stored.status,JSON.stringify(compactReport(stored)),stored.updatedAt,id).run();
        this.keys.delete(id);this.jobs.delete(id);this.signatures.delete(id);
        await this.ctx.storage.delete('stop:'+id);
        await this.ctx.storage.setAlarm(Date.now()+50);
      }
      return Response.json({id},{status:202});
    });
  }

  async alarm() {
    const db=this.env.DB;
    const work=await this.ctx.blockConcurrencyWhile(async()=>{
      if(this.active)return;
      const row=await db.prepare(`SELECT id,data,owner_id,lock_token FROM runs
        WHERE queue_mode IS NOT NULL AND status IN ('ready','running') ORDER BY created_at,rowid LIMIT 1`).first<JobRow>();
      if(!row)return;
      await this.ctx.storage.setAlarm(Date.now()+9*60_000);
      const job:StoredJob=this.jobs.get(row.id)??JSON.parse(row.data), controller=new AbortController();
      restoreJobMode(job);
      const key=this.keys.get(row.id), lock=crypto.randomUUID();
      this.active={job,controller};
      if(await this.ctx.storage.get('stop:'+job.id))controller.abort();
      else if(!key||row.lock_token)job.queueError='队列服务中断，请重新提交检测。';
      else if(job.mode!=='quick'&&job.packageId!==enginePackage)job.queueError='历史测试计划已停止执行，请新建检测。';
      else {
        job.status='running';job.queueState='running';
        await db.prepare('UPDATE runs SET status=?,data=?,lock_token=?,lock_at=? WHERE id=?')
          .bind(job.status,JSON.stringify(compactReport(job)),lock,Date.now(),job.id).run();
      }
      return {job,controller,key,lock};
    });
    if(!work)return;
    const {job,controller,key,lock}=work;
    try {
      if(!controller.signal.aborted&&!job.queueError) {
        await this.sampleBatch(job,key!,lock,controller.signal);
        scoreJob(job);
        if(job.completed===job.total&&job.results.every(result=>result.status==='error'))
          job.queueError=job.results[0].error||'上游请求失败。';
      }
    }catch(error){
      if(!controller.signal.aborted)job.queueError=error instanceof AppError?error.message:'队列服务中断，请重新提交检测。';
    }
    await this.ctx.blockConcurrencyWhile(async()=>{
      const stopped=controller.signal.aborted;
      const done=stopped||!!job.queueError||job.completed===job.total;
      if(stopped)this.stopJob(job);
      else {
        if(job.queueError)for(const item of job.sampling??[])if(item.state!=='done'&&item.state!=='error'&&item.state!=='skipped')item.state='stopped';
        if(done){job.queueState=job.queueError?'failed':'completed';job.status=job.queueError?'cancelled':'completed';job.completedAt=new Date().toISOString();}
        job.updatedAt=new Date().toISOString();
      }
      await db.batch([
        db.prepare('UPDATE runs SET status=?,protocol=?,data=?,updated_at=?,lock_token=NULL,lock_at=NULL WHERE id=?')
          .bind(job.status,job.protocol,JSON.stringify(compactReport(job)),job.updatedAt,job.id),
        ...automaticReviewStatements(db,job),
      ]);
      if(done){this.keys.delete(job.id);this.jobs.delete(job.id);this.signatures.delete(job.id);}
      await this.ctx.storage.delete('stop:'+job.id);
      this.active=undefined;
      await this.ctx.storage.setAlarm(Date.now()+50);
    });
  }

  private sampleBatch(job:StoredJob,key:string,lock:string,signal:AbortSignal) {
    const signature=this.signatures.get(job.id)??{};this.signatures.set(job.id,signature);
    return sampleJobWindow(job,key,lock,signal,this.env.DB,signature);
  }
}

export async function sampleJobWindow(job:StoredJob,key:string,lock:string,signal:AbortSignal,db:D1Database,signature:SignatureContext={},maxSamples?:number) {
    const validateUrl = createUrlValidationScope();
    const sampling = job.sampling ??= pendingSamples(job.probes);
    const settled = new Map(job.results.map(result => [result.probeId, result]));
    const slots = job.probes.map(probe => settled.get(probe.id));
    for (const [index,result] of slots.entries()) {
      if (result) sampling[index].state = result.skipped ? 'skipped' : result.status === 'error' ? 'error' : 'done';
    }
    const batch = nextSampleBatch(job);
    if (!batch.length && job.completed < job.total) throw new AppError('测试依赖未完成，无法继续检测。');
    let lastWrite = 0;
    let trailing: ReturnType<typeof setTimeout> | undefined;
    let writes = Promise.resolve();
    // Persist transitions immediately and coalesce token updates. Ordered snapshots cannot
    // overwrite newer results when multiple response streams produce a frame together.
    const checkpoint = (transition: boolean) => {
      if(signal.aborted)return;
      const now = Date.now();
      if (!transition && now - lastWrite < 500) {
        trailing ??= setTimeout(() => checkpoint(true),500 - (now-lastWrite));
        return;
      }
      clearTimeout(trailing);
      trailing = undefined;
      lastWrite = now;
      const snapshot = JSON.stringify(compactReport(job));
      writes = writes.then(async () => {
        await db.prepare('UPDATE runs SET data=? WHERE id=? AND lock_token=?')
          .bind(snapshot,job.id,lock).run();
      });
      // A failed checkpoint is handled after all paid calls settle.
      void writes.catch(() => {});
    };
    try { await runSampleWindow(job,async index => {
      const probe = job.probes[index];
      const item = sampling[index];
      let result: ProbeResult;
      try {
        const events = {
          attempt(number:number,retrying:boolean,error?:string) {
            item.lastError = error;
            item.startedAt = retrying ? undefined : Date.now();
            item.attempt = number;
            item.state = retrying ? 'retrying' : 'requesting';
            item.received = 0;
            checkpoint(true);
          },
          receiving(count:number) {
            const changed = item.state !== 'receiving';
            item.state = 'receiving';
            item.received = count;
            checkpoint(changed);
          },
        };
        if(probe.id.startsWith('aig-signature:')){
          const context=signature;
          result=await sampleAigSignature(job,key,probe,context,events,signal,validateUrl);
        }else if(probe.benchmarkId==='models')result=await sampleModels(job,key,probe,events,signal,validateUrl);
        else result=await sampleLm(job,key,probe,events,signal,validateUrl);
        evaluateAudit(probe,result,job.model);
        evaluateGsm(probe,result);
      } catch (error) {
        if(signal.aborted){item.state='stopped';return;}
        rethrowSamplingLimit(error);
        result = {probeId:probe.id, cellId:probe.cellId, name:probe.name, category:probe.category,
          status:'error', expected:'', passed:false, response:'', inputTokens:null, outputTokens:null,
          reportedModel:null, latencyMs:0, error:error instanceof AppError ? error.message : '采样未完成。'};
      }
      if (new TextEncoder().encode(JSON.stringify([job,result])).byteLength > 1_000_000) {
        result.response = '';
        result.status = 'error';
        result.error = '原始回答超过本次报告大小上限。';
      }
      // Preserve successful evidence immediately, in challenge order even when #3 finishes first.
      slots[index] = result;
      job.results = slots.filter((value): value is ProbeResult => value !== undefined);
      item.state = result.skipped ? 'skipped' : result.status === 'error' ? 'error' : 'done';
      item.lastError = result.error;
      job.completed = job.results.length;
      checkpoint(true);
    },signal,{maxSamples}); } finally {
      clearTimeout(trailing);
      await writes;
    }
}
