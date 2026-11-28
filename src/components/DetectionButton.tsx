import { useLayoutEffect, useRef } from 'react';
import { Button } from 'panelui-web/button';
import { t } from '../lib/i18n';

export type DetectionButtonState = 'idle' | 'starting' | 'running' | 'pausing';
export function DetectionButton({state, disabled, onPause}: {
  state:DetectionButtonState; disabled?:boolean; onPause:()=>void;
}) {
  const ink=useRef<HTMLSpanElement>(null);
  const active=state!=='idle';
  const previous=useRef(false);
  useLayoutEffect(()=>{
    const element=ink.current;
    if(!element||previous.current===active)return;
    previous.current=active;
    const from=getComputedStyle(element).transform;
    const end=active?'translate(-50%, -50%) scale(1)':'translate(-50%, -50%) scale(0)';
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frames=active?[
      {transform:from,offset:0},
      {transform:'translate(-70%, -28%) scale(.12, .22)',offset:.14},
      {transform:'translate(-52%, -52%) scale(.48, .36)',offset:.43},
      {transform:'translate(-50%, -50%) scale(1.05, .94)',offset:.78},
      {transform:end,offset:1},
    ]:[
      {transform:from,offset:0},
      {transform:'translate(-50%, -50%) scale(.54, .40)',offset:.38},
      {transform:'translate(-50%, -50%) scale(.20, .32)',offset:.66},
      {transform:'translate(-50%, -50%) scale(.10, .06)',offset:.86},
      {transform:end,offset:1},
    ];
    const animation=element.animate(frames,{duration:reduced?0:active?740:640,easing:'cubic-bezier(.22,.68,.28,1)',fill:'forwards'});
    return()=>{element.style.transform=getComputedStyle(element).transform;animation.cancel();};
  },[active]);
  const label=state==='pausing'?t('正在暂停'):active?t('暂停检测'):t('开始检测');
  return <Button size="md" type={active?'button':'submit'} className="start-detection detection-button font-semibold"
    data-state={state} disabled={state==='pausing'||state==='starting'||(!active&&disabled)}
    onClick={active?onPause:undefined} aria-busy={state==='starting'||state==='pausing'}>
    <span ref={ink} className="detection-ink" aria-hidden="true"/>
    <span className="detection-button-label">{label}</span>
  </Button>;
}
