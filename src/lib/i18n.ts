import { useSyncExternalStore } from 'react';
import { messages } from './messages';
export type Language='zh'|'en'|'ja';
export const languageNames: Record<Language,string>={zh:'中文',en:'English',ja:'日本語'};
export const localeNames: Record<Language,string>={zh:'zh-CN',en:'en-US',ja:'ja-JP'};
const listeners=new Set<()=>void>();
const storageKey='mollyprobe.language';
let language:Language='zh';
if(typeof window!=='undefined'){
  try{const stored=localStorage.getItem(storageKey);if(stored==='en'||stored==='ja')language=stored;}catch{/* In-memory selection remains available. */}
  document.documentElement.lang=localeNames[language];
}
export const getLanguage=()=>language;
export const getLocale=()=>localeNames[language];
export function setLanguage(value:Language){
  language=value;document.documentElement.lang=localeNames[value];
  try{localStorage.setItem(storageKey,value);}catch{/* Storage is optional. */}
  listeners.forEach(listener=>listener());
}
export function useLanguage(){return useSyncExternalStore(callback=>{listeners.add(callback);return()=>{listeners.delete(callback);};},getLanguage,()=> 'zh' as Language);}
export function translate(key:string,lang:Language,params:Record<string,string|number>={}){
  const template=lang==='zh'?key:messages[key]?.[lang==='en'?0:1]??key;
  return template.replace(/\{(\d+)\}/g,(match,index)=>String(params[index]??match));
}
export function t(key:string,params:Record<string,string|number>={}){return translate(key,language,params);}
