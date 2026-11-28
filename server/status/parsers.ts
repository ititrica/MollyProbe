import type { ServiceState } from '../../shared/status';
import type { ServiceDefinition, StatusSource } from './catalog';
export interface Component {id:string; name:string; state:ServiceState; parent?:string}
const object = (value:unknown): value is Record<string,any> => !!value && typeof value === 'object' && !Array.isArray(value);
const stateMap:Record<string,ServiceState> = {
  operational:'operational', available:'operational', unavailable:'outage', outage:'outage', degraded_performance:'degraded', degraded:'degraded',
  partial_outage:'outage', major_outage:'outage', full_outage:'outage', under_maintenance:'maintenance', maintenance:'maintenance',
  SERVICE_INFORMATION:'degraded', SERVICE_DISRUPTION:'degraded', SERVICE_OUTAGE:'outage', AVAILABLE:'operational',
};
export const normalizeState = (value:unknown):ServiceState => typeof value === 'string' ? stateMap[value] ?? 'unknown' : 'unknown';
export function worstState(states:ServiceState[]):ServiceState {
  if (!states.length) return 'unknown';
  for (const state of ['outage','degraded','maintenance','unknown','operational'] as const) if (states.includes(state)) return state;
  return 'unknown';
}
function statuspage(data:unknown):Component[] {
  if (!object(data) || !Array.isArray(data.components) || !data.components.length) throw Error('Invalid status summary');
  const components:Component[] = data.components.map((c:unknown) => {
    if (!object(c) || typeof c.id !== 'string' || typeof c.name !== 'string') throw Error('Invalid component');
    return {id:c.id,name:c.name,state:normalizeState(c.status),parent:typeof c.group_id === 'string' ? c.group_id : undefined};
  });
  const byId = new Map(components.map(c=>[c.id,c]));
  return components.map(c=> {
    let parent=c.parent, name=c.name; const seen=new Set([c.id]);
    while(parent && byId.has(parent) && !seen.has(parent) && seen.size<10) {
      seen.add(parent);const next=byId.get(parent)!;name=next.name+' / '+name;parent=next.parent;
    }
    return {...c,name};
  });
}

/** Parse JSON only. Never evaluate an upstream script. Ignore historical calendar
 * data: only the live page + active_changes payload defines current health. */
function flashcat(html:string):Component[] {
  const chunks:string[]=[];
  for (const match of html.matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/gs)) {
    try { const frame=JSON.parse(match[1]); if (frame[0]===1 && typeof frame[1]==='string') chunks.push(frame[1]); } catch { /* Non-data frame. */ }
  }
  let live:Record<string,any>|undefined;
  let budget=60000;
  function find(value:unknown,depth=0) {
    if (live || depth>40 || --budget<0) return;
    if (object(value)) {
      const data=value.initialData;
      if (object(data) && object(data.page) && Array.isArray(data.page.components) && Array.isArray(data.active_changes)) {live=data;return;}
      for(const child of Object.values(value))find(child,depth+1);
    } else if(Array.isArray(value)) for(const child of value)find(child,depth+1);
  }
  for(const record of chunks.join('').split('\n')) {
    const colon=record.indexOf(':'); if(colon<0)continue;
    try{find(JSON.parse(record.slice(colon+1)));}catch{ /* RSC reference or text record. */ }
  }
  return flashcatLive(live);
}
function flashcatLive(value:unknown, source?:StatusSource):Component[] {
  if(!object(value)||!object(value.page)||!Array.isArray(value.page.components)||!value.page.components.length||!Array.isArray(value.active_changes))throw Error('Missing live component summary');
  const live=value;
  if(source?.expectedPage && (live.page.page_id!==source.expectedPage.id||live.page.custom_domain!==source.expectedPage.domain))throw Error('Unexpected status page');
  const components:Component[] = live.page.components.map((c:any)=>{
    if(typeof c.component_id!=='string'||typeof c.name!=='string')throw Error('Invalid component');
    return {id:c.component_id,name:c.name,state:normalizeState(c.status ?? 'operational'),parent:c.section_id};
  });
  for(const change of live.active_changes) {
    if(!object(change))throw Error('Invalid active incident');
    if(['resolved','completed','maintenance_complete','scheduled'].includes(change.status))continue;
    const updates=Array.isArray(change.updates)?[...change.updates].sort((a,b)=>b.at_seconds-a.at_seconds):[];
    // The active summary publishes authoritative current affected_components;
    // updates are only a fallback for older Flashcat page payloads.
    const affected=change.affected_components ?? updates[0]?.component_changes ?? updates[0]?.affected_components;
    if(!Array.isArray(affected)||!affected.length)throw Error('Unmapped active incident');
    for(const item of affected) {
      const state=normalizeState(item.status);
      const matching=components.filter(c=>c.id===item.component_id || (item.section_id && c.parent===item.section_id));
      if(!matching.length)throw Error('Unmapped incident component');
      for(const c of matching)c.state=worstState([c.state,state]);
    }
  }
  return components;
}

export function parseSource(source:StatusSource, body:string):unknown {
  if(source.format==='flashcat')return flashcat(body);
  const data:unknown=JSON.parse(body);
  if(source.format==='flashcat-json')return flashcatLive(object(data)&&!data.error?data.data:undefined,source);
  if(source.format==='statuspage')return statuspage(data);
  if(!Array.isArray(data) || data.some(i=>!object(i)||typeof i.begin!=='string'||!Number.isFinite(Date.parse(i.begin))
    ||(i.end!=null&&(typeof i.end!=='string'||!Number.isFinite(Date.parse(i.end))))
    ||!Array.isArray(i.affected_products)||i.affected_products.some((p:unknown)=>!object(p)||(typeof p.title!=='string'&&typeof p.current_title!=='string'))))throw Error('Invalid Google feed');
  return data;
}
export function serviceComponents(source:StatusSource, data:unknown, definition:ServiceDefinition, now:number):Component[] {
  if(source.format!=='google')return (data as Component[]).filter(c=>definition.match?.test(c.name));
  const names=definition.products ?? [];
  const active=(data as Record<string,any>[]).filter(i=> Date.parse(i.begin)<=now && (!i.end || Date.parse(i.end)>now));
  // These are explicitly catalogued products in Google's official incident feeds;
  // a validated empty active incident list means no currently reported incident.
  return names.map(name=>({id:name,name,state:worstState(['operational',...active.filter(i=>i.affected_products.some((p:any)=>p.title===name || p.current_title===name))
    .map(i=>normalizeState(i.most_recent_update?.status ?? i.status_impact))])}));
}
