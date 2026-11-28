import { useLayoutEffect, useRef } from 'react';
import { useCompactNavigation } from './useCompactNavigation';

/** Preserve the centered capsule; hide the wordmark only when its real width collides. */
export function useBrandFit(language:string) {
  const header=useRef<HTMLDivElement>(null);
  const compact=useCompactNavigation();
  useLayoutEffect(()=>{
    const element=header.current;
    const brand=element?.querySelector<HTMLElement>('.brand');
    const word=element?.querySelector<HTMLElement>('.brand-wordmark');
    const image=brand?.querySelector('img');
    const nav=element?.querySelector<HTMLElement>('.site-navigation');
    if(!element||!brand||!word||!image)return;
    const measure=()=>{
      if(compact||!nav){delete element.dataset.wordmarkHidden;return;}
      const needed=image.getBoundingClientRect().width+parseFloat(getComputedStyle(brand).gap)+word.getBoundingClientRect().width;
      const available=nav.getBoundingClientRect().left-brand.getBoundingClientRect().left-12;
      element.dataset.wordmarkHidden=String(needed>available);
    };
    const observer=new ResizeObserver(measure);
    for(const target of [element,word,image,nav])if(target)observer.observe(target);
    measure();
    void document.fonts.ready.then(measure);
    return()=>observer.disconnect();
  },[language,compact]);
  return header;
}
