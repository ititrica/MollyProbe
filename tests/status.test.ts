import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions, Response as MFResponse } from 'miniflare';
import { collectStatus, emptySnapshot, expireStatus, refreshInterval } from '../server/status/collector';
import { sources, providers } from '../server/status/catalog';
import { parseSource, serviceComponents, worstState } from '../server/status/parsers';
import { statusHistoryBuckets, statusInterval, statusStaleAfter, type StatusSnapshot } from '../shared/status';

const now=Date.parse('2026-11-28T12:00:00Z');
const component=(id:string,name:string,status='operational',group_id?:string)=>({id,name,status,group_id});
const rsc=(initialData:unknown)=>'<script>self.__next_f.push('+JSON.stringify([1,'a:'+JSON.stringify(['$',{initialData}])+'\n'])+')</script>';
const flashComponents=[{component_id:'api',name:'API服务'},{component_id:'chat',name:'对话服务'}];
const officialBody=(url:string)=>{
  const source=Object.values(sources).find(s=>s.url===url||s.fallbackUrls?.includes(url))!;
  if(source.format==='google')return '[]';
  if(source.format==='flashcat-json')return JSON.stringify({data:{page:{page_id:source.expectedPage!.id,custom_domain:source.expectedPage!.domain,components:source===sources.minimax?[{component_id:'text',name:'文本模型'}]:flashComponents},active_changes:[]}});
  if(source===sources.mistral)return JSON.stringify({components:[component('api','Completion API'),component('work','Vibe')]});
  if(source.format==='flashcat')return rsc({page:{components:flashComponents},active_changes:[]});
  return JSON.stringify({components:[component('a','Chat Completions'),component('b','Conversations'),component('c','Codex'),component('d','Claude API'),component('e','claude.ai','degraded_performance'),component('f','Claude Code')]});
};
const getService=(s:StatusSnapshot,id:string,category:'api'|'chat'|'work'='api')=>s.providers.find(p=>p.id===id)!.services[category]!;
const successfulFetch=(async(input:RequestInfo|URL)=>new Response(officialBody(String(input)))) as typeof fetch;

describe('official status parsers and product scopes',()=>{
  it('separates Claude chat incidents from API and Work',()=>{
    const parsed=parseSource(sources.claude,officialBody(sources.claude.url));
    const provider=providers.find(p=>p.id==='anthropic')!;
    expect(worstState(serviceComponents(sources.claude,parsed,provider.services.api!,now).map(c=>c.state))).toBe('operational');
    expect(worstState(serviceComponents(sources.claude,parsed,provider.services.chat!,now).map(c=>c.state))).toBe('degraded');
  });
  it('uses Kimi group ancestry, not its web-app internal API, for the public API',()=>{
    const parsed=parseSource(sources.kimi,JSON.stringify({components:[component('s','SaaS'),component('k','Kimi'),component('w','Kimi Code'),component('api','Open API','operational','s'),component('web-api','API','major_outage','k'),component('code','Models','operational','w')]}));
    const provider=providers.find(p=>p.id==='kimi')!;
    expect(serviceComponents(sources.kimi,parsed,provider.services.api!,now).map(c=>c.id)).toEqual(['api']);
    expect(worstState(serviceComponents(sources.kimi,parsed,provider.services.chat!,now).map(c=>c.state))).toBe('outage');
    expect(worstState(serviceComponents(sources.kimi,parsed,provider.services.work!,now).map(c=>c.state))).toBe('operational');
  });
  it('excludes Git operations and unrelated Windsurf hosting',()=>{
    for(const [id,good,bad] of [['github','Copilot','Git Operations'],['windsurf','Cascade','Netlify']]){
      const parsed=parseSource(sources[id],JSON.stringify({components:[component('a',good),component('b',bad,'major_outage')]}));
      const definition=providers.find(p=>p.id===id)!.services.work!;
      expect(serviceComponents(sources[id],parsed,definition,now).map(c=>c.id)).toEqual(['a']);
    }
  });
  it('never promotes malformed summaries or unknown component states to normal',()=>{
    expect(()=>parseSource(sources.openai,'{"components":[]}')).toThrow();
    expect(()=>parseSource(sources.openai,'<html>OK</html>')).toThrow();
    const parsed=parseSource(sources.openai,JSON.stringify({components:[component('x','Chat Completions','new-status')]}));
    expect(worstState(serviceComponents(sources.openai,parsed,providers[0].services.api!,now).map(c=>c.state))).toBe('unknown');
  });
  it('reads only Flashcat live components, ignoring historical failures',()=>{
    const parsed=parseSource({...sources.minimax,format:'flashcat'},rsc({page:{components:flashComponents},active_changes:[],history:[{status:'major_outage'}]}));
    expect(parsed).toMatchObject([{state:'operational'},{state:'operational'}]);
  });
  it('maps the latest Flashcat incident update and preserves unaffected products',()=>{
    const parsed=parseSource({...sources.minimax,format:'flashcat'},rsc({page:{components:flashComponents},active_changes:[{status:'investigating',updates:[{at_seconds:2,component_changes:[{component_id:'api',status:'major_outage'}]},{at_seconds:1,component_changes:[{component_id:'api',status:'degraded_performance'}]}]}]}));
    expect(parsed).toMatchObject([{state:'outage'},{state:'operational'}]);
  });
  it('rejects unmapped Flashcat incidents and does not execute script contents',()=>{
    expect(()=>parseSource({...sources.minimax,format:'flashcat'},rsc({page:{components:flashComponents},active_changes:[{status:'investigating'}]}))).toThrow();
    expect(()=>parseSource({...sources.minimax,format:'flashcat'},'<script>self.__next_f.push([1,(()=>{throw Error("executed")})()])</script>')).toThrow('Missing live');
  });
  it('uses exact Google product and incident times, not whole-cloud state',()=>{
    const incidents=[{begin:'2026-11-27T01:00:00Z',end:'2026-11-27T02:00:00Z',affected_products:[{title:'Vertex AI'}],most_recent_update:{status:'SERVICE_OUTAGE'}},
      {begin:'2026-11-29T01:00:00Z',affected_products:[{title:'Vertex AI'}],most_recent_update:{status:'SERVICE_OUTAGE'}},
      {begin:'2026-11-27T01:00:00Z',affected_products:[{title:'Cloud Storage'}],most_recent_update:{status:'SERVICE_OUTAGE'}},
      {begin:'2026-11-28T01:00:00Z',affected_products:[{title:'Gemini Code Assist'}],most_recent_update:{status:'SERVICE_DISRUPTION'}}];
    const parsed=parseSource(sources.gcp,JSON.stringify(incidents));
    const def=providers.find(p=>p.id==='google')!;
    expect(worstState(serviceComponents(sources.gcp,parsed,def.services.api!,now).map(c=>c.state))).toBe('operational');
    expect(worstState(serviceComponents(sources.gcp,parsed,def.services.work!,now).map(c=>c.state))).toBe('degraded');
    expect(()=>parseSource(sources.gcp,'{}')).toThrow();
  });
});

describe('shared status collector',()=>{
  it('starts unknown and only requests the catalog, once per source, with at most four in flight',async()=>{
    expect(emptySnapshot().providers.every(p=>Object.values(p.services).every(s=>s.state==='unknown'))).toBe(true);
    let active=0,peak=0;const calls:string[]=[];
    const result=await collectStatus(undefined,(async(input,init)=>{
      calls.push(String(input));expect(init?.redirect).toBe('manual');peak=Math.max(peak,++active);
      await new Promise(r=>setTimeout(r,5));active--;return new Response(officialBody(String(input)));
    }) as typeof fetch,now);
    expect(calls.sort()).toEqual(Object.values(sources).map(s=>s.url).sort());expect(peak).toBe(4);
    expect(getService(result,'openai').state).toBe('operational');
    expect(getService(result,'anthropic','chat').state).toBe('degraded');
    expect(getService(result,'cohere','work')).toBeUndefined();
    expect(result.refreshing).toBe(false);
  });
  it('retries only failed DeepSeek, MiniMax and Mistral feeds within the same round',async()=>{
    const failures=new Set(['deepseek','minimax','mistral'].map(id=>sources[id].url));
    const attempts=new Map<string,number>();
    const result=await collectStatus(undefined,(async(input)=>{
      const url=String(input), count=(attempts.get(url)??0)+1;attempts.set(url,count);
      if(failures.has(url)&&count===1)return new Response(null,{status:503});
      return successfulFetch(input);
    }) as typeof fetch,now);
    expect(getService(result,'deepseek').state).toBe('operational');
    expect(getService(result,'minimax')).toMatchObject({state:'operational',components:[{name:'文本模型',state:'operational'}]});
    expect(getService(result,'mistral').state).toBe('operational');
    expect(attempts.get(sources.minimax.url)).toBe(2);
    expect(attempts.get(sources.mistral.fallbackUrls![0])).toBe(1);
    expect(attempts.get(sources.openai.url)).toBe(1);
  });
  it('distinguishes degradation, unavailability and maintenance using component state',()=>{
    for(const [upstream,expected] of [['degraded_performance','degraded'],['partial_outage','outage'],['major_outage','outage'],['operational','operational'],['under_maintenance','maintenance']]) {
      const parsed=parseSource(sources.claude,JSON.stringify({components:[component('web','claude.ai',upstream)],status:{indicator:'major'}}));
      expect(worstState(serviceComponents(sources.claude,parsed,providers.find(p=>p.id==='anthropic')!.services.chat!,now).map(c=>c.state))).toBe(expected);
    }
  });
  it('retains timestamps and marks last-known data stale on upstream failure',async()=>{
    const previous=await collectStatus(undefined,successfulFetch,now);
    const next=await collectStatus(previous,(async()=>new Response(null,{status:503})) as typeof fetch,now+refreshInterval);
    expect(getService(next,'openai')).toMatchObject({state:'operational',stale:true,error:'fetch',checkedAt:new Date(now).toISOString()});
    expect(next.checkedAt).toBe(previous.checkedAt);expect(next.attemptedAt).not.toBe(previous.attemptedAt);
    expect(getService(await collectStatus(next,successfulFetch,now+2*refreshInterval),'openai').stale).toBe(false);
  });
  it('rejects redirects and oversized sources without blocking healthy sources',async()=>{
    const result=await collectStatus(undefined,(async(input)=>{
      if(String(input)===sources.openai.url)return new Response(null,{status:302,headers:{location:'https://untrusted.example/'}});
      if([sources.deepseek.url,...sources.deepseek.fallbackUrls!].includes(String(input)))return new Response('x'.repeat(3*1024*1024+1));
      return successfulFetch(input);
    }) as typeof fetch,now);
    expect(getService(result,'openai')).toMatchObject({state:'unknown',error:'fetch'});
    expect(getService(result,'deepseek')).toMatchObject({state:'unknown',error:'fetch'});
    expect(getService(result,'anthropic').state).toBe('operational');
  });
  it('does not substitute a global green summary for a missing product mapping',async()=>{
    const result=await collectStatus(undefined,(async()=>new Response(JSON.stringify({components:[component('unrelated','Website')],status:{indicator:'none'}}))) as typeof fetch,now);
    expect(getService(result,'openai')).toMatchObject({state:'unknown',error:'mapping'});
  });
  it('marks old cache stale even when the polling process stopped',async()=>{
    const previous=await collectStatus(undefined,successfulFetch,now);
    expect(getService(expireStatus(previous,now+statusStaleAfter+1),'openai').stale).toBe(true);
    expect(getService(previous,'openai').stale).toBe(false);
  });
});

describe('Workers status endpoint and persistent alarm',()=>{
  let mf:Miniflare;let outbound=0;
  beforeAll(async()=>{
    const bundle=await build({stdin:{contents:`
      import app, {StatusCollector} from './server/index.ts';
      export default app;
      export class TestCollector extends StatusCollector {
        constructor(ctx){super(ctx);this.testState=ctx;}
        async fetch(request){
          if(new URL(request.url).pathname==='/fixture-seed'){await this.testState.storage.put('status-v1',await request.json());return new Response('ok');}
          if(new URL(request.url).pathname==='/fixture-offset'){await this.testState.storage.setAlarm(Date.now()+400000);return new Response('ok');}
          if(new URL(request.url).pathname==='/fixture-storage')return Response.json({snapshot:await this.testState.storage.get('status-v1'),alarm:await this.testState.storage.getAlarm()});
          return super.fetch();
        }
      }`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',loader:{'.bin':'binary'},platform:'browser',target:'es2022'});
    mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-11-28',d1Databases:['DB'],durableObjects:{STATUS_COLLECTOR:{className:'TestCollector',useSQLite:true}},bindings:{APP_ENV:'development'},outboundService:async req=>{
      outbound++;return new MFResponse(officialBody(req.url));
    }}));
  });
  afterAll(async()=>{await mf?.dispose();});
  it('serves visitors without sessions, performs one shared refresh and persists the next alarm',async()=>{
    const initial=await mf.dispatchFetch('http://localhost/api/status');expect(initial.status).toBe(200);expect(initial.headers.get('set-cookie')).toBeNull();
    const namespace=await mf.getDurableObjectNamespace('STATUS_COLLECTOR');
    const stub=namespace.get(namespace.idFromName('official-status'));
    const readStorage=async()=>await(await stub.fetch('https://status.internal/fixture-storage')).json() as {snapshot?:StatusSnapshot;alarm:number};
    let result:StatusSnapshot|undefined;
    for(let i=0;i<80;i++){
      result=(await readStorage()).snapshot;if(result?.checkedAt)break;
      await new Promise(r=>setTimeout(r,25));
    }
    expect(result?.checkedAt).toBeTruthy();expect(getService(result!,'openai').state).toBe('operational');
    expect(outbound).toBe(Object.keys(sources).length);
    const responses=await Promise.all(Array.from({length:12},()=>mf.dispatchFetch('http://localhost/api/status')));
    for(const response of responses){expect(response.status).toBe(200);expect(response.headers.get('set-cookie')).toBeNull();}
    expect(outbound).toBe(Object.keys(sources).length);
    expect((await readStorage()).alarm).toBeGreaterThan(Date.now());
    expect((await readStorage()).alarm%statusInterval).toBe(0);
    await stub.fetch('https://status.internal/fixture-offset');
    await mf.dispatchFetch('http://localhost/api/status');
    expect((await readStorage()).alarm%statusInterval).toBe(0);
    expect(outbound).toBe(Object.keys(sources).length);
    const expired=structuredClone(result!);
    const oldStamp=new Date(Date.now()-2*60*60*1000).toISOString();
    expired.historyEndAt=oldStamp;expired.checkedAt=oldStamp;
    expired.providers.push({...expired.providers[0],id:'qwen',name:'deleted-provider'});
    const minimax=expired.providers.find(p=>p.id==='minimax')!;
    minimax.services.chat={...getService(expired,'openai'),label:'MiniMax'};
    for(const provider of expired.providers)for(const service of Object.values(provider.services)){
      service.checkedAt=oldStamp;service.history=Array(90).fill('operational');
    }
    await stub.fetch('https://status.internal/fixture-seed',{method:'POST',body:JSON.stringify(expired)});
    await mf.dispatchFetch('http://localhost/api/status');
    const persisted=(await readStorage()).snapshot!;
    expect(persisted.providers.map(p=>p.id)).toEqual(providers.map(p=>p.id));
    expect(persisted.providers.find(p=>p.id==='minimax')!.services.chat).toBeUndefined();
    expect(getService(persisted,'openai')).toMatchObject({checkedAt:null,state:'unknown',components:[]});
    expect(getService(persisted,'openai').history).toHaveLength(statusHistoryBuckets);
    expect(getService(persisted,'openai').history!.every(s=>s==='unknown')).toBe(true);
    expect(JSON.stringify(persisted)).not.toContain('deleted-provider');
  });
});

describe('observed status history',()=>{
  it('uses a six-minute cadence and discards legacy one-minute buckets',async()=>{
    expect(refreshInterval).toBe(360000);
    const old=await collectStatus(undefined,successfulFetch,now);
    old.refreshInterval=60000;
    for(const provider of old.providers)for(const service of Object.values(provider.services))service.history=Array(60).fill('operational');
    const pruned=expireStatus(old,now);
    expect(pruned.refreshInterval).toBe(360000);
    expect(getService(pruned,'openai').history).toEqual(Array(10).fill('unknown'));
    expect(getService(expireStatus(pruned,now+refreshInterval+1000),'openai').stale).toBe(false);
  });
  it('starts gray, keeps only observed six-minute buckets and never backfills downtime',async()=>{
    const first=await collectStatus(undefined,successfulFetch,now);
    expect(getService(first,'openai').history).toHaveLength(statusHistoryBuckets);
    expect(getService(first,'openai').history!.filter(s=>s==='operational')).toHaveLength(1);
    const sameMinute=await collectStatus(first,successfulFetch,now+20000);
    expect(getService(sameMinute,'openai').history!.filter(s=>s==='operational')).toHaveLength(1);
    const gap=await collectStatus(sameMinute,successfulFetch,now+4*statusInterval);
    expect(getService(gap,'openai').history!.slice(-5)).toEqual(['operational','unknown','unknown','unknown','operational']);
    const failed=await collectStatus(gap,(async()=>new Response(null,{status:502})) as typeof fetch,now+5*statusInterval);
    expect(getService(failed,'openai').history!.at(-1)).toBe('unknown');
    const later=await collectStatus(failed,successfulFetch,now+(statusHistoryBuckets+5)*statusInterval);
    expect(getService(later,'openai').history!.filter(s=>s==='operational')).toHaveLength(1);
  });
});

describe('native official summaries',()=>{
  it('uses only the verified official DeepSeek fallback on network failure',async()=>{
    const calls:string[]=[];
    const result=await collectStatus(undefined,(async(input)=>{
      calls.push(String(input));
      if(String(input)===sources.deepseek.url)throw new TypeError('TLS connection failed');
      return successfulFetch(input);
    }) as typeof fetch,now);
    expect(calls.filter(url=>url.includes('6410630422455'))).toEqual([sources.deepseek.url,...sources.deepseek.fallbackUrls!]);
    expect(getService(result,'deepseek').state).toBe('operational');
  });
  it('keeps only the requested providers and MiniMax API',()=>{
    expect(providers.map(p=>p.id)).toEqual(['openai','anthropic','google','deepseek','kimi','minimax','xai','mistral','cohere','perplexity','github','cursor','windsurf']);
    expect(Object.keys(providers.find(p=>p.id==='minimax')!.services)).toEqual(['api']);
  });
  it('validates DeepSeek tenant identity and reads current affected components',()=>{
    const data={page:{page_id:6410630422455,custom_domain:'status.deepseek.com',components:flashComponents},active_changes:[{status:'investigating',affected_components:[{component_id:'chat',status:'partial_outage'}],updates:[{component_changes:[{component_id:'api',status:'full_outage'}]}]}]};
    const parsed=parseSource(sources.deepseek,JSON.stringify({data}));
    expect(parsed).toMatchObject([{state:'operational'},{state:'outage'}]);
    expect(()=>parseSource(sources.deepseek,JSON.stringify({data:{...data,page:{...data.page,custom_domain:'other.example'}}}))).toThrow('Unexpected status page');
    expect(()=>parseSource(sources.deepseek,JSON.stringify({error:{message:'not found'}}))).toThrow();
  });
  it('keeps Grok API, web chat and Work separate from Cursor and unrelated services',()=>{
    const parsed=parseSource(sources.xai,JSON.stringify({components:[
      component('api','Grok API: Chat','available'),component('chat','Grok: grok.com','degraded'),
      component('mobile','Grok: Android','unavailable'),component('console','Grok API: Console','unavailable'),
      component('cursor','Grok Build and Cursor: Desktop','available'),component('bot','Grok Bot','available'),
      component('origin','Origin','unavailable'),component('website','Websites: x.ai','unavailable'),
    ]}));
    const grok=providers.find(p=>p.id==='xai')!;
    const state=(definition:any)=>worstState(serviceComponents(sources.xai,parsed,definition,now).map(c=>c.state));
    expect(state(grok.services.api!)).toBe('operational');expect(state(grok.services.chat!)).toBe('degraded');
    expect(state(grok.services.work!)).toBe('operational');expect(state(providers.find(p=>p.id==='cursor')!.services.work!)).toBe('operational');
  });
  it('uses one native xAI request for both Grok and Cursor',async()=>{
    const calls:string[]=[];
    await collectStatus(undefined,(async(input)=>{calls.push(String(input));return successfulFetch(input);}) as typeof fetch,now);
    expect(calls.filter(url=>url===sources.xai.url)).toHaveLength(1);
    expect(calls.some(url=>url.includes('/api/compat/'))).toBe(false);
  });
});
