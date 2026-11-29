import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../lib/i18n';
import { Button } from 'panelui-web/button';
import { Card } from 'panelui-web/card';
import { BloubAvatar } from '../components/BloubAvatar';
import { DetectionButton, type DetectionButtonState } from '../components/DetectionButton';
import { useBloubBehavior } from '../lib/useBloubBehavior';
import type { SampleProgress } from '../../shared/types';
import type { BloubExpression, BloubGaze } from '../vendor/bloub/expressions';
import StatusMark from '../components/StatusMark';

// Development-only route. Uses production components, with no API calls or records.
export default function AnimationPreview(){
  const [phase,setPhase]=useState<'idle'|'running'|'pausing'|'paused'|'match'|'mismatch'|'suspected'|'unknown'|'failed'>('idle');
  const [override,setOverride]=useState<BloubExpression>();
  const [stalled,setStalled]=useState(false);
  const [attempt,setAttempt]=useState(1);
  const retryAt=useRef(0);
  const [gaze,setGaze]=useState<BloubGaze>();
  const [notice,setNotice]=useState<number>();
  const [progress,setProgress]=useState(0);
  const stopping=useRef<ReturnType<typeof setTimeout>>(undefined);
  const result=phase==='match'||phase==='mismatch'?phase:phase==='unknown'||phase==='suspected'||phase==='failed'?'unknown':undefined;
  const working=phase==='running'||phase==='pausing';
  const buttonState:DetectionButtonState=working?phase:'idle';
  function show(next:typeof phase){clearTimeout(stopping.current);setPhase(next);setGaze(undefined);setNotice(Date.now());setProgress(0);setOverride(undefined);setStalled(false);setAttempt(1);retryAt.current=0;}
  function pause(){setPhase('pausing');stopping.current=setTimeout(()=>setPhase('paused'),1400);}
  useEffect(()=>()=>clearTimeout(stopping.current),[]);
  useEffect(()=>{
    if(phase!=='running'||stalled)return;
    const timer=setInterval(()=>setProgress(p=>(p+.018)%.98),250);
    return()=>clearInterval(timer);
  },[phase,stalled]);
  const samples=useMemo<SampleProgress[]>(()=>[0,1,2].map(index=>({
    name:'sample '+index,attempt:index===0?attempt:1,expected:300,
    state:index===0&&Date.now()-retryAt.current<800?'retrying':progress?'receiving':'requesting',
    received:Math.floor(progress*(1-index*.14)*300),
  })),[progress,attempt]);
  const outcome=phase==='idle'||working?undefined:phase==='paused'?'cancelled':phase==='unknown'?'insufficient':phase;
  const automatic=useBloubBehavior({active:working,samples,outcome,finishedAt:notice});
  const expression=override??automatic;
  const label={idle:'等待检测',running:'检测中',pausing:'正在暂停',paused:'已暂停',match:'匹配',mismatch:'不匹配',suspected:'疑似',unknown:'数据不足',failed:'检测失败'}[phase];
  return <>
    <div className="page-heading"><h1>{t("动画预览")}</h1></div>
    <div className="animation-preview">
      <Card className="animation-controls">
        <Card.Content>
          <h2>{t("检测状态")}</h2>
          <div className="preview-options">{([
            ['idle','待机'],['running','开始检测'],['match','相符'],['mismatch','不相符'],['suspected','疑似'],['unknown','数据不足'],['failed','检测失败'],
          ] as const).map(([state,text])=><Button key={state} data-preview-phase={state} variant={phase===state?'default':'outline'} size="sm" onClick={()=>show(state)}>{t(text)}</Button>)}</div>
          <h2>{t("表情")}</h2>
          <div className="preview-options" data-controls="expressions">{([
            [undefined,'自动'],['confused','困惑'],['skeptical','怀疑'],['bored','无趣'],
          ] as const).map(([expression,text])=><Button key={text} aria-label={t(text)} data-expression-option={expression??'auto'}
            variant={override===expression?'default':'outline'} size="sm" onClick={()=>setOverride(expression)}>{t(text)}</Button>)}</div>
          {working&&<div className="preview-options mt-3">
            <Button aria-label={t(stalled?'恢复接收':'模拟等待')} size="sm" variant="outline" disabled={phase==='pausing'} onClick={()=>{setOverride(undefined);setStalled(!stalled);}}>{t(stalled?'恢复接收':'模拟等待')}</Button>
            <Button aria-label={t('模拟重试')} size="sm" variant="outline" disabled={phase==='pausing'||attempt>=3} onClick={()=>{setOverride(undefined);retryAt.current=Date.now();setAttempt(n=>n+1);}}>{t('模拟重试')}</Button>
          </div>}
          <h2>{t("眼神方向")}</h2>
          <div className="preview-options">{([
            [undefined,'自动'],['left','向左'],['right','向右'],['down','向下'],
          ] as const).map(([direction,text])=><Button key={text} variant={gaze===direction?'default':'outline'} size="sm" onClick={()=>setGaze(direction)}>{t(text)}</Button>)}</div>
          <h2>{t("开始与暂停")}</h2>
          <form onSubmit={event=>{event.preventDefault();show('running');}}><DetectionButton state={buttonState} onPause={pause}/></form>
          <p className="preview-note">{t("仅演示动效，不发送检测请求。")}</p>
        </Card.Content>
      </Card>
      <figure className="fingerprint-signal preview-signal" data-phase={phase}>
        <BloubAvatar working={working} expression={expression} gaze={gaze} result={result} noticeStart={notice}/>
        <figcaption>
          <div role="status"><strong className="fingerprint-state">{t(label)}</strong></div>
          <ul className="sample-marks">{[0,1,2].map(i=><li key={i}>
            <StatusMark label={t('数组样本 {0}',{0:i+1})} status={working?'running':phase==='failed'?'failed':result?'done':phase==='paused'?'cancelled':'pending'}
              progress={working&&progress>0?Math.min(.99,progress*(1-i*.14)):undefined} size={19} fontSize={13}
              color="var(--brand-accent-ink)" doneColor="var(--brand-accent-ink)" strike={false}/>
            <small>{working?Math.floor(progress*(1-i*.14)*100)+'%':t(phase==='failed'?'采样失败':result?'测试完成':phase==='paused'?'已中断':'等待测试')}</small>
          </li>)}</ul>
        </figcaption>
      </figure>
    </div>
  </>;
}
