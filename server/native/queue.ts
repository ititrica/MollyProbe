import { newJob, scoreJob, type JobInput, type StoredJob } from '../jobs';
import { sampleJobWindow } from '../queue';
import { automaticReviewStatements } from '../leaderboard';
import { AppError } from '../security';
import type { SignatureContext } from '../aig/signature';
import { compactReport } from '../../shared/report-summary';

export const maxActiveJobs=6;
type Active={job:StoredJob;controller:AbortController;done:Promise<void>};
type SampleWindow=typeof sampleJobWindow;
function stop(job:StoredJob,error?:string) {
  for(const item of job.sampling??[])if(!['done','error','skipped'].includes(item.state))item.state='stopped';
  job.status='cancelled';job.queueState=error?'failed':'cancelled';
  job.completedAt=job.updatedAt=new Date().toISOString();
  if(error)job.queueError=error;else delete job.queueError;
}

/** Single-process, six-task FIFO executor. Keys/signatures never enter SQLite. */
export class NativeQueue {
  private readonly keys=new Map<string,string>();
  private readonly jobs=new Map<string,StoredJob>();
  private readonly active=new Map<string,Active>();
  private pumping:Promise<void>|undefined;
  private requested=false;
  private closed=false;
  private faulted=false;
  constructor(private readonly db:D1Database,private readonly sample:SampleWindow=sampleJobWindow) {}
  get activeCount(){return this.active.size;}
  get healthy(){return !this.closed&&!this.faulted;}
  async recover() {
    const rows=await this.db.prepare("SELECT data FROM runs WHERE queue_mode IS NOT NULL AND status IN ('ready','running')").all<{data:string}>();
    for(const row of rows.results){const job:StoredJob=JSON.parse(row.data);stop(job,'服务已重启，请重新提交检测。');await this.persist(job);}
  }
  async fetch(request:Request) {
    if(new URL(request.url).pathname==='/cancel')return this.cancel(await request.json() as {id:string;owner:string});
    if(!this.healthy)return Response.json({error:'检测服务维护中，请稍后重试。'},{status:503});
    const {input,owner}=await request.json() as {input:JobInput;owner:string};
    const existing=await this.db.prepare('SELECT owner_id FROM runs WHERE id=?').bind(input.id).first<{owner_id:string}>();
    if(existing)return existing.owner_id===owner?Response.json({id:input.id},{status:202}):new Response(null,{status:409});
    const job=newJob(input);
    try {
      await this.db.prepare(`INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,review_status,data,created_at,updated_at,queue_mode)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(job.id,owner,job.providerName,job.model,job.protocol,job.suite,job.suiteVersion,job.status,job.reviewStatus,JSON.stringify(compactReport(job)),job.createdAt,job.updatedAt,job.mode).run();
    } catch(error) {
      if(String(error).includes('queue full'))return new Response(null,{status:429});
      // Concurrent duplicate submission may have inserted while this one awaited.
      const row=await this.db.prepare('SELECT owner_id FROM runs WHERE id=?').bind(job.id).first<{owner_id:string}>();
      if(row)return row.owner_id===owner?Response.json({id:job.id},{status:202}):new Response(null,{status:409});
      throw error;
    }
    this.keys.set(job.id,input.apiKey);
    this.jobs.set(job.id,job);
    this.schedule();
    return Response.json({id:job.id},{status:202});
  }
  private schedule() {
    this.requested=true;
    if(this.closed||this.faulted||this.pumping)return;
    this.pumping=(async()=>{do{this.requested=false;await this.pump();}while(this.requested&&!this.closed&&!this.faulted);})()
      .catch(()=>{this.faulted=true;console.error('MollyProbe queue persistence failed');}).finally(()=>{this.pumping=undefined;if(this.requested)this.schedule();});
  }
  private async pump() {
    while(!this.closed&&this.active.size<maxActiveJobs) {
      const row=await this.db.prepare("SELECT data FROM runs WHERE queue_mode IS NOT NULL AND status='ready' ORDER BY created_at,rowid LIMIT 1").first<{data:string}>();
      if(!row)break;
      const saved:StoredJob=JSON.parse(row.data),job=this.jobs.get(saved.id),key=this.keys.get(saved.id);
      if(!job)break;
      if(!key)break; // The submitting request has not installed its in-memory key yet.
      const controller=new AbortController(),lock=crypto.randomUUID();
      job.status='running';job.queueState='running';
      const active:Active={job,controller,done:Promise.resolve()};
      this.active.set(job.id,active);
      const claimed=await this.db.prepare("UPDATE runs SET status='running',data=?,lock_token=?,lock_at=? WHERE id=? AND status='ready'").bind(JSON.stringify(compactReport(job)),lock,Date.now(),job.id).run();
      if(!claimed.meta.changes){this.active.delete(job.id);continue;}
      active.done=this.execute(active,key,lock).catch(()=>{this.faulted=true;console.error('MollyProbe task persistence failed');}).finally(()=>{
        this.keys.delete(job.id);this.jobs.delete(job.id);this.active.delete(job.id);
        // A finished task opens exactly one slot; waiting jobs keep FIFO order.
        setTimeout(()=>this.schedule(),0);
      });
    }
  }
  private async execute({job,controller}:Active,key:string,lock:string) {
    const signature:SignatureContext={};
    try {
      while(!controller.signal.aborted&&job.completed<job.total) {
        const completed=job.completed;
        // Native Node has no Workers per-invocation fetch quota. Request fan-out
        // remains 3/5/1 inside the shared dependency-aware sampler.
        await this.sample(job,key,lock,controller.signal,this.db,signature,Infinity);
        scoreJob(job);
        if(job.completed===completed&&!controller.signal.aborted)throw new AppError('测试依赖未完成，无法继续检测。');
        if(!controller.signal.aborted)await this.persist(job,lock);
      }
      if(controller.signal.aborted)stop(job);
      else if(job.results.every(result=>result.status==='error'))stop(job,job.results[0]?.error||'上游请求失败。');
      else {job.status='completed';job.queueState='completed';job.completedAt=job.updatedAt=new Date().toISOString();}
    } catch(error) {
      stop(job,controller.signal.aborted?undefined:error instanceof AppError?error.message:'检测服务中断，请重新提交。');
    }
    await this.persist(job);
  }
  private persist(job:StoredJob,lock?:string) {
    job.updatedAt=new Date().toISOString();
    return this.db.batch([
      this.db.prepare('UPDATE runs SET status=?,protocol=?,data=?,updated_at=?,lock_token=?,lock_at=? WHERE id=?')
        .bind(job.status,job.protocol,JSON.stringify(compactReport(job)),job.updatedAt,lock??null,lock?Date.now():null,job.id),
      ...automaticReviewStatements(this.db,job),
    ]);
  }
  private async cancel({id,owner}:{id:string;owner:string}) {
    const row=await this.db.prepare('SELECT data FROM runs WHERE id=? AND owner_id=?').bind(id,owner).first<{data:string}>();
    if(!row)return new Response(null,{status:404});
    const active=this.active.get(id);
    if(active){active.job.queueState='pausing';active.controller.abort();}
    else {
      const job:StoredJob=this.jobs.get(id)??JSON.parse(row.data);
      if(!['completed','cancelled'].includes(job.status)){stop(job);await this.persist(job);this.keys.delete(id);this.jobs.delete(id);this.schedule();}
    }
    return Response.json({id},{status:202});
  }
  async close() {
    this.closed=true;
    await this.pumping;
    for(const work of this.active.values())work.controller.abort();
    await Promise.all([...this.active.values()].map(work=>work.done));
    await this.recover();
    this.keys.clear();
    this.jobs.clear();
  }
}
