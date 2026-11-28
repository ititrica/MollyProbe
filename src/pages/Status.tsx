import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, CircleHelp, CircleAlert, RefreshCw, Search, Wrench } from 'lucide-react';
import { Alert } from 'panelui-web/alert';
import { Button } from 'panelui-web/button';
import { Card } from 'panelui-web/card';
import { Input } from 'panelui-web/input';
import { Spinner } from 'panelui-web/spinner';
import { statusCategories, serviceStateNames, statusHistoryWindow, statusInterval, statusStaleAfter, statusHistoryBuckets, type ServiceStatus, type StatusSnapshot } from '../../shared/status';
import brandSources from '../../public/brands/sources.json';
import { getLocale, t } from '../lib/i18n';
import { api } from '../lib/api';

const icons=Object.fromEntries(brandSources.map(source=>[source.id,source.path]));
function ProviderIcon({id,name}:{id:string;name:string}){
  const [failed,setFailed]=useState(false);
  return <span className="provider-logo">{icons[id]&&!failed?<img src={icons[id]} alt="" width="24" height="24" loading="lazy" onError={()=>setFailed(true)}/>:<span aria-hidden="true">{name.slice(0,1)}</span>}</span>;
}
function ServiceLine({service,endAt}:{service:ServiceStatus;endAt?:string}){
  const stale=service.stale || (!!service.checkedAt && Date.now()-Date.parse(service.checkedAt)>statusStaleAfter);
  const state=stale||service.error?'unknown':service.state;
  const label=stale?t('更新延迟'):service.error==='fetch'?t('获取失败'):!service.checkedAt&&service.sourceUrl?t('同步中'):t(serviceStateNames[state]);
  const Icon=state==='operational'?Check:state==='maintenance'?Wrench:state==='unknown'?CircleHelp:CircleAlert;
  const end=Math.floor(Date.now()/statusInterval)*statusInterval;
  const history=statusHistoryWindow(service.history,endAt,Date.now());
  const observed=history.filter(s=>s!=='unknown').length;
  const description=[label,...service.components.map(c=>c.name+': '+t(serviceStateNames[c.state])),service.checkedAt?t('采集于')+' '+new Date(service.checkedAt).toLocaleString(getLocale()):t('尚无可用的官方状态数据')].join('\n');
  const name=<><span className="service-state" data-state={state} aria-label={label}><Icon size={12} strokeWidth={2.5}/></span><span className="service-name">{t(service.label)}</span></>;
  return <div className="provider-service">
    <div className="service-line">
      {service.sourceUrl?<a className="service-title" href={service.sourceUrl} title={description} target="_blank" rel="noopener noreferrer">{name}</a>:<div className="service-title" title={description}>{name}</div>}
      <span className="service-current" data-state={state} title={description}>{label}</span>
    </div>
    <div className="service-history" role="img" aria-label={t('过去 60 分钟')+' · '+label+' · '+t('已采集 {0}/10 次；每 6 分钟采集一次。',{'0':observed})}>
      {history.map((value,index)=><span key={index} data-state={value} title={new Date(end-(statusHistoryBuckets-1-index)*statusInterval).toLocaleTimeString(getLocale(),{hour:'2-digit',minute:'2-digit'})+' · '+t(value==='unknown'?'尚未采集':serviceStateNames[value])}/>)}
    </div>
  </div>;
}
export default function Status(){
  const [snapshot,setSnapshot]=useState<StatusSnapshot>();
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const [query,setQuery]=useState('');
  const refresh=useRef<()=>void>(()=>{});
  useEffect(()=>{
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>,busy=false;
    async function load(){
      if(busy||controller.signal.aborted||document.hidden)return;
      busy=true;setLoading(true);clearTimeout(timer);let interval=statusInterval;
      try{
        const result=await api<StatusSnapshot>('/api/status',{signal:controller.signal});
        if(controller.signal.aborted)return;
        setSnapshot(result);setError('');
        interval=result.refreshing?3000:Math.max(1000,(Math.floor(Date.now()/statusInterval)+1)*statusInterval-Date.now()+1000);
      }catch(e){if(!controller.signal.aborted)setError((e as Error).message);}
      finally{busy=false;if(!controller.signal.aborted){setLoading(false);timer=setTimeout(load,interval);}}
    }
    refresh.current=()=>void load();
    const onVisibility=()=>{clearTimeout(timer);if(!document.hidden)void load();};
    document.addEventListener('visibilitychange',onVisibility);void load();
    return()=>{controller.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',onVisibility);};
  },[]);
  const rows=snapshot?.providers.filter(p=>(t(p.name)+' '+p.name+' '+p.website+' '+Object.values(p.services).map(s=>t(s.label)).join(' ')).toLowerCase().includes(query.trim().toLowerCase()))??[];
  return <>
    <div className="page-heading status-heading"><h1>Status</h1><div className="status-controls">
      <Input.Group className="status-search"><Input.Addon><Search size={14}/></Input.Addon><Input aria-label={t('搜索厂商或服务')} placeholder={t('搜索厂商或服务')} value={query} onChange={e=>setQuery(e.target.value)}/></Input.Group>
      <Button variant="outline" size="sm" onClick={()=>refresh.current()} disabled={loading} aria-label={t('刷新')} title={t('刷新')}><RefreshCw size={14} className={loading?'animate-spin':''}/></Button>
    </div></div>
    {error&&<Alert tone="destructive" variant="plain" className="mb-4"><Alert.Icon/><Alert.Description>{t(error)}</Alert.Description></Alert>}
    {!snapshot?<div className="status-empty" role="status"><Spinner size="sm"/>{t('正在同步官方状态…')}</div>:rows.length?<div className="provider-grid">
      {rows.map(provider=><Card as="article" key={provider.id} className="provider-card">
        <header className="provider-header"><a className="provider-title" href={provider.website} target="_blank" rel="noopener noreferrer"><ProviderIcon id={provider.id} name={provider.name}/><h2>{t(provider.name)}</h2><ArrowUpRight size={14}/></a></header>
        <div className="provider-services">{statusCategories.map(category=>provider.services[category]&&<ServiceLine key={category} service={provider.services[category]!} endAt={snapshot.historyEndAt}/>)}</div>
        <footer className="provider-footer"><span>{t('过去 60 分钟')}</span><span>{t('现在')}</span></footer>
      </Card>)}
    </div>:<div className="status-empty">{t('没有匹配的厂商或服务')}</div>}
    <div className="status-footnote"><span title={t('灰色为未采集或无数据；状态条为本站采集记录。')}>{t('官方状态 · 每 6 分钟同步')}</span><span className="status-updated" aria-live="polite">{snapshot?.checkedAt?t('更新于')+' '+new Date(snapshot.checkedAt).toLocaleTimeString(getLocale(),{hour12:false}):snapshot&&!snapshot.refreshing?t('暂未获取到官方状态'):t('正在获取官方状态')}</span></div>
  </>;
}
