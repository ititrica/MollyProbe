import { useEffect, useRef, useState } from 'react';
import { advanceBloub, idleBehavior, type BloubActivity } from './bloub-behavior';
import type { BloubExpression } from '../vendor/bloub/expressions';

export function useBloubBehavior({active,samples,reconnecting,outcome,finishedAt,visible=true}:BloubActivity & {visible?:boolean}) {
  const memory=useRef(idleBehavior());
  const [expression,setExpression]=useState<BloubExpression>('rest');
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    function update(){
      clearTimeout(timer);
      const now=Date.now();
      memory.current=advanceBloub(memory.current,{active,samples,reconnecting,outcome,finishedAt},now);
      setExpression(memory.current.expression);
      const remaining=memory.current.holdUntil-now;
      if(visible&&!document.hidden&&remaining>0)timer=setTimeout(update,remaining);
    }
    update();document.addEventListener('visibilitychange',update);
    return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',update);};
  },[active,samples,reconnecting,outcome,finishedAt,visible]);
  return expression;
}
