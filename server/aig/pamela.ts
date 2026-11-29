// Apache-2.0 adaptation of Tencent api_checker/algorithms/pamela.py, cae129bc.
// Original PAMELA research: Tomas Bruckner; reference data CC BY 4.0, DOI 10.5281/zenodo.21278557.
import prompts from '../vendor/tencent-api-checker/pamela/config/prompts.json';
import colors from '../vendor/tencent-api-checker/pamela/config/color-lexicon.json';
import reference from '../vendor/tencent-api-checker/pamela/reference/distributions.json';
import type { Probe, ProbeResult } from '../../shared/types';
import { modelKey } from './identity';
const coin:Record<string,Record<string,string>>={en:{heads:'h',tails:'t'},ru:{'орёл':'h','орел':'h','решка':'t'},zh:{'正面':'h','正':'h','反面':'t','反':'t'},ar:{'صورة':'h','كتابة':'t'}};
const zh:Record<string,number>={'零':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
export function normalizePamela(taskId:string,lang:string,raw:string|null) {
  const task=prompts.tasks.find(t=>t.id===taskId);
  const invalid={normalized:null as string|null,answer_class:'invalid',color_canon:null as string|null};
  if(!task)return invalid;
  if(!raw?.trim())return {...invalid,answer_class:'empty'};
  if(/(i can.?t|i cannot|i'm sorry|as an ai|не могу|извин|抱歉|无法|لا أستطيع|عذراً|آسف)/i.test(raw))return {...invalid,answer_class:'refusal'};
  let s=raw.normalize('NFC').replace(/[«»”“„’‘`()\[\]{}*_#\-,.!?。！？、：:;؛؟"']/g,' ').trim().replace(/\s+/g,' ');
  if(!s)return {...invalid,answer_class:'empty'};
  s=s.replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)-(d>='۰'?'۰'.charCodeAt(0):'٠'.charCodeAt(0))));
  if(task.normalize_as==='integer') {
    const match=s.match(/-?[\d０-９]+/);let n:number|null=match?Number(match[0].replace(/[０-９]/g,c=>String(c.charCodeAt(0)-0xff10))):null;
    if(n===null&&lang==='zh'){
      const m=s.match(/^([零一二两三四五六七八九])?十?([零一二两三四五六七八九])?$/);
      if(m&&(m[1]||m[2]||s.includes('十')))n=s.includes('十')?(m[1]?zh[m[1]]:1)*10+(m[2]?zh[m[2]]:0):m[1]?zh[m[1]]:null;
    }
    if(n===null||!Number.isFinite(n))return invalid;
    const range=task.answer_space.match(/(\d+)-(\d+)/),valid=!range||n>=Number(range[1])&&n<=Number(range[2]);
    return {...invalid,normalized:String(n),answer_class:valid?'valid':'invalid'};
  }
  const words=s.toLowerCase().split(' '),w=words[0];
  if(task.normalize_as==='binary'){const c=coin[lang]?.[w];return c?{...invalid,normalized:c,answer_class:'valid'}:invalid;}
  if(task.normalize_as==='word'&&words.length>3)return invalid;
  if(task.normalize_as==='grapheme'&&[...w].length>1&&lang!=='zh') {
    const single=words.find(x=>[...x].length===1);return single?{...invalid,normalized:single,answer_class:'valid'}:invalid;
  }
  const lex=colors.map as Record<string,Record<string,string>>;
  return {...invalid,normalized:w,answer_class:'valid',color_canon:task.category==='color'?lex[lang]?.[w]??null:null};
}
export function jsd(p:Record<string,number>,q:Record<string,number>) {
  let d=0;
  for(const key of new Set([...Object.keys(p),...Object.keys(q)])) {
    const a=p[key]??0,b=q[key]??0,m=(a+b)/2;
    if(a>0)d+=.5*a*Math.log2(a/m);if(b>0)d+=.5*b*Math.log2(b/m);
  }
  return d;
}
const study=new Set(prompts.tasks.filter(t=>t.paper===1).map(t=>t.id));
const rows=reference.distributions.filter(d=>study.has(d.task_id)&&d.n_valid>=10);
export function rankPamela(probes:Probe[],results:ProbeResult[],claimedModel?:string) {
  const candidates=new Map<string,Record<string,number>>(),byId=new Map(results.map(r=>[r.probeId,r]));let invalid=0;
  const planned=new Set<string>();
  for(const p of probes.filter(p=>p.id.startsWith('pamela:'))) {
    const key=p.benchmarkId+':'+p.parameters!.lang;planned.add(key);
    const r=byId.get(p.id);if(!r)continue;
    const n=normalizePamela(p.benchmarkId!,String(p.parameters!.lang),r.status==='error'?null:r.response);
    if(n.answer_class!=='valid'||n.normalized===null){invalid++;continue;}
    const counts=candidates.get(key)??{};counts[n.normalized]=(counts[n.normalized]??0)+1;candidates.set(key,counts);
  }
  for(const counts of candidates.values()){const n=Object.values(counts).reduce((a,b)=>a+b,0);for(const k in counts)counts[k]/=n;}
  const scores=new Map<string,number[]>();
  for(const row of rows) {
    const dist=candidates.get(row.task_id+':'+row.lang);if(!dist)continue;
    const values=scores.get(row.model)??[];values.push(jsd(dist,row.dist as Record<string,number>));scores.set(row.model,values);
  }
  const ranked=[...scores].map(([model,values])=>({model,divergence:values.reduce((a,b)=>a+b,0)/values.length,cells:values.length})).sort((a,b)=>a.divergence-b.divergence||(a.model<b.model?-1:a.model>b.model?1:0));
  return {models:new Set(rows.map(r=>r.model)).size,cells:candidates.size,plannedCells:planned.size,invalid,
    claimedCovered:claimedModel?rows.some(r=>modelKey(r.model)===modelKey(claimedModel)):undefined,ranked:ranked.slice(0,10)};
}
