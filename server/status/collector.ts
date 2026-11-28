import { statusCategories, statusHistoryBuckets, statusInterval, statusStaleAfter, statusHistoryWindow, type ServiceStatus, type StatusSnapshot } from '../../shared/status';
import { providers, sources, type ProviderDefinition, type StatusSource } from './catalog';
import { parseSource, serviceComponents, worstState } from './parsers';
export const refreshInterval=statusInterval;
export const staleAfter=statusStaleAfter;
const maxBytes=3*1024*1024;
const cacheKey='status-v1';

export function emptySnapshot():StatusSnapshot {
  return {checkedAt:null,attemptedAt:null,refreshing:true,refreshInterval,providers:providers.map(provider=>({
    id:provider.id,name:provider.name,region:provider.region,website:provider.website,
    services:Object.fromEntries(statusCategories.flatMap(category=>{
      const service=provider.services[category];
      return service?[[category,{label:service.label,state:'unknown',sourceUrl:service.source?sources[service.source].page:undefined,checkedAt:null,stale:false,components:[]}]]:[];
    })),
  }))};
}
async function fetchSourceUrl(source:StatusSource, url:string, fetcher:typeof fetch) {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),20000);
  try {
    // Workers supports follow/manual; reject redirects through the HTTP status
    // instead of using the browser-only redirect:error mode.
    const response=await fetcher(url,{signal:controller.signal,redirect:'manual',headers:{Accept:source.format==='flashcat'?'text/html':'application/json'}});
    if(!response.ok || !response.body){await response.body?.cancel();throw Error('Source unavailable');}
    const reader=response.body.getReader(), decoder=new TextDecoder();let bytes=0,body='';
    try {
      while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;
        if(bytes>maxBytes){await reader.cancel();throw Error('Source too large');}body+=decoder.decode(value,{stream:true});}
      body+=decoder.decode();
    }finally{reader.releaseLock();}
    return parseSource(source,body);
  }finally{clearTimeout(timeout);}
}
async function fetchSource(source:StatusSource,fetcher:typeof fetch) {
  const urls=[source.url,...source.fallbackUrls??[]];
  // Retry the failed feed only, within this collection round. Cap at three
  // requests per source (39 total), including any fixed official fallback.
  for(let attempt=0;attempt<3;attempt++) {
    if(attempt)await new Promise(resolve=>setTimeout(resolve,150*attempt));
    try{return await fetchSourceUrl(source,urls[attempt%urls.length],fetcher);}catch{/* Never promote an unobserved interval to green. */}
  }
  throw Error('Official source unavailable');
}
export async function collectStatus(previous:StatusSnapshot|undefined, fetcher:typeof fetch=fetch, now=Date.now()):Promise<StatusSnapshot> {
  previous=previous?expireStatus(previous,now):undefined;
  const queue=Object.entries(sources);
  const collected=new Map<string,{data?:unknown;ok:boolean}>();
  await Promise.all(Array.from({length:4},async()=>{
    while(queue.length){const [id,source]=queue.shift()!;
      try{collected.set(id,{data:await fetchSource(source,fetcher),ok:true});}catch{collected.set(id,{ok:false});}}
  }));
  const next=emptySnapshot();const stamp=new Date(now).toISOString();
  next.checkedAt=collected.size && [...collected.values()].some(r=>r.ok)?stamp:previous?.checkedAt??null;
  next.attemptedAt=stamp;next.refreshing=false;
  next.providers.forEach((provider,index)=>{
    const definition:ProviderDefinition=providers[index];
    for(const category of statusCategories){
      const service=provider.services[category];const def=definition.services[category];
      if(!service||!def?.source)continue;
      const result=collected.get(def.source);
      if(result?.ok){
        const components=serviceComponents(sources[def.source],result.data,def,now);
        Object.assign(service,{state:worstState(components.map(c=>c.state)),checkedAt:stamp,components:components.map(({name,state})=>({name,state})),
          ...(components.length?{}:{error:'mapping'})} satisfies Partial<ServiceStatus>);
      }else{
        const last=previous?.providers.find(p=>p.id===provider.id)?.services[category];
        if(last?.checkedAt&&last.label===service.label&&last.sourceUrl===service.sourceUrl)Object.assign(service,last,{stale:true});
        service.error='fetch';
      }
    }
  });
  recordHistory(next,previous,now);
  return next;
}
/** Ten six-minute observations, not synthetic uptime or backfilled incidents. */
export function recordHistory(next:StatusSnapshot,previous:StatusSnapshot|undefined,now:number) {
  const end=Math.floor(now/refreshInterval)*refreshInterval;
  next.historyEndAt=new Date(end).toISOString();
  for(const provider of next.providers)for(const category of statusCategories){
    const service=provider.services[category];if(!service)continue;
    const old=previous?.providers.find(p=>p.id===provider.id)?.services[category]?.history;
    const history=statusHistoryWindow(old,previous?.historyEndAt,now);
    history[statusHistoryBuckets-1]=service.stale||service.error?'unknown':service.state;
    service.history=history;
  }
}
export function expireStatus(snapshot:StatusSnapshot,now=Date.now()):StatusSnapshot {
  const end=Math.floor(now/statusInterval)*statusInterval;
  const cutoff=end-(statusHistoryBuckets-1)*statusInterval;
  // Rebuild from the current catalog, so deleted providers/services cannot
  // survive in persisted snapshots or be served until the next successful poll.
  const next=emptySnapshot();
  next.providers.forEach(provider=>{
    const oldProvider=snapshot.providers.find(p=>p.id===provider.id);
    for(const category of statusCategories){
      const service=provider.services[category], old=oldProvider?.services[category];
      if(!service||!old||service.label!==old.label||service.sourceUrl!==old.sourceUrl)continue;
      const age=old.checkedAt?Date.parse(old.checkedAt):NaN;
      // Buckets from a different cadence must not be reinterpreted as six-minute data.
      const history=statusHistoryWindow(snapshot.refreshInterval===statusInterval?old.history:undefined,snapshot.historyEndAt,now);
      if(Number.isFinite(age)&&age>=cutoff){
        Object.assign(service,old,{history,stale:old.stale||now-age>staleAfter});
      }else{
        Object.assign(service,{history,stale:!!old.checkedAt||old.stale,...(old.error?{error:old.error}:{})});
      }
    }
  });
  return {...snapshot,refreshInterval,checkedAt:snapshot.checkedAt&&Date.parse(snapshot.checkedAt)>=cutoff?snapshot.checkedAt:null,
    historyEndAt:new Date(end).toISOString(),providers:next.providers};
}

/** One collector for every visitor. Alarm-backed polling continues without a
 * browser tab and never competes with the paid model-detection queue. */
export class StatusCollector {
  private collecting:Promise<void>|undefined;
  constructor(private readonly ctx:DurableObjectState) {}
  async fetch() {
    const snapshot=await this.ctx.storage.transaction(async storage=>{
      const cached=await storage.get<StatusSnapshot>(cacheKey);
      if(!cached)return emptySnapshot();
      const pruned=expireStatus(cached);
      if(JSON.stringify(pruned)!==JSON.stringify(cached))await storage.put(cacheKey,pruned);
      return pruned;
    });
    const now=Date.now(), bucket=Math.floor(now/refreshInterval)*refreshInterval;
    const due=!snapshot.attemptedAt || Date.parse(snapshot.attemptedAt)<bucket;
    const alarm=await this.ctx.storage.getAlarm();
    const next=due?now+1:bucket+refreshInterval;
    // Migrate an old offset/cadence alarm and share exactly the chart's windows.
    // An active round owns its recovery alarm; visitors never start a second one.
    if(!this.collecting&&(alarm===null||alarm>next+1000))await this.ctx.storage.setAlarm(next);
    return Response.json({...snapshot,refreshing:due || !!this.collecting});
  }
  async alarm() {
    if(this.collecting)return this.collecting;
    this.collecting=this.refresh();
    try{await this.collecting;}finally{this.collecting=undefined;}
  }
  private async refresh() {
    // Schedule recovery before touching external sources, so a process restart
    // cannot leave the public status page permanently stale.
    await this.ctx.storage.setAlarm((Math.floor(Date.now()/refreshInterval)+1)*refreshInterval);
    const cached=await this.ctx.storage.get<StatusSnapshot>(cacheKey);
    const previous=cached?expireStatus(cached):undefined;
    if(previous)await this.ctx.storage.put(cacheKey,previous);
    const next=await collectStatus(previous);
    await this.ctx.storage.put(cacheKey,next);
  }
}
