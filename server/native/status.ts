import { collectStatus, emptySnapshot, expireStatus, refreshInterval } from '../status/collector';
import type { StatusSnapshot } from '../../shared/status';

/** Persistent official snapshots, independent of model-task slots and visitors. */
export class NativeStatus {
  private timer:ReturnType<typeof setTimeout>|undefined;
  private collecting:Promise<void>|undefined;
  private closed=false;
  constructor(private readonly db:D1Database) {}
  async fetch() {
    const row=await this.db.prepare("SELECT value FROM runtime_kv WHERE id='status-v1'").first<{value:string}>();
    const snapshot=row?expireStatus(JSON.parse(row.value)):emptySnapshot();
    return Response.json({...snapshot,refreshing:!!this.collecting});
  }
  start() {this.schedule(1);}
  private schedule(delay:number) {
    if(this.closed)return;
    this.timer=setTimeout(()=>{
      this.collecting=this.refresh().catch(()=>{console.error('MollyProbe status persistence failed');}).finally(()=>{
        this.collecting=undefined;this.schedule(refreshInterval-Date.now()%refreshInterval);
      });
    },delay);
    this.timer.unref();
  }
  private async refresh() {
    const row=await this.db.prepare("SELECT value FROM runtime_kv WHERE id='status-v1'").first<{value:string}>();
    const next=await collectStatus(row?JSON.parse(row.value) as StatusSnapshot:undefined);
    await this.db.prepare("INSERT INTO runtime_kv(id,value) VALUES('status-v1',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").bind(JSON.stringify(next)).run();
  }
  async close(){this.closed=true;clearTimeout(this.timer);await this.collecting;}
}
