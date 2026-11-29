import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { blinkDelays, capsulePath } from "../vendor/bloub/face";
import { flowerPath } from "../vendor/bloub/flower";
import { faceWithGaze, type BloubGaze, notification, notificationPop, type BloubExpression } from "../vendor/bloub/expressions";
import type { DetectionMode } from '../../shared/jobs';

const blink = [
  {transform: "scaleY(1)", offset: 0},
  {transform: "scaleY(0.06)", offset: 0.45},
  {transform: "scaleY(1)", offset: 1},
];

// The result symbols use the same round-ended strokes as Bloub's eyes.
function stroke(x1: number, y1: number, x2: number, y2: number) {
  const thickness = 10;
  const length = Math.hypot(x2 - x1, y2 - y1);
  const angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
  return <path d={capsulePath(length + thickness, thickness)}
    transform={`translate(${(x1 + x2) / 2} ${(y1 + y2) / 2}) rotate(${angle})`}/>;
}

type Result = "match" | "mismatch" | "unknown";

function ResultGlyph({result}: {result: Result}) {
  if (result === "match") return <>{stroke(-22, 0, -6, 17)}{stroke(-6, 17, 23, -20)}</>;
  if (result === "mismatch") return <>{stroke(-18, -18, 18, 18)}{stroke(-18, 18, 18, -18)}</>;
  return <>
    <path d="M-16 -13 C-16 -32 17 -33 17 -13 C17 -1 0 0 0 12"
      fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round"/>
    <circle cy="29" r="5.5"/>
  </>;
}

export function BloubAvatar({expression, result, noticeStart, gaze, working=false, mode='quick'}: {
  expression: BloubExpression; result?: Result; noticeStart?: number; gaze?:BloubGaze; working?:boolean; mode?:DetectionMode;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const body=useRef<SVGGElement>(null);
  const rotation=useRef({angle:0,speed:0});
  const previousMode=useRef(mode);
  const turn=useRef<{from:number;direction:number;elapsed:number} | undefined>(undefined);
  const [looking,setLooking]=useState<BloubGaze>();
  useEffect(()=>{
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    if(previousMode.current!==mode) {
      const order=['quick','advanced','full'];
      turn.current={from:rotation.current.angle,direction:Math.sign(order.indexOf(mode)-order.indexOf(previousMode.current)),elapsed:0};
      previousMode.current=mode;
    }
    let frame=0, previous=0, elapsed=0;
    function draw(time:number){
      const delta=previous?Math.min(50,time-previous):0;previous=time;elapsed+=delta;
      const target=working?35+145*(.5+.5*Math.sin(elapsed/900)):0;
      const current=rotation.current;
      const switching=turn.current;
      if(switching) {
        switching.elapsed+=delta;
        const progress=Math.min(1,switching.elapsed/1100);
        // Smooth acceleration then deceleration, exactly one turn in the
        // selected direction. Restart from the current angle on rapid changes.
        const eased=progress-Math.sin(2*Math.PI*progress)/(2*Math.PI);
        current.angle=switching.from+switching.direction*360*eased;
        current.speed=0;
        if(progress===1)turn.current=undefined;
      }else {
        current.speed+=(target-current.speed)*(1-Math.exp(-delta/240));
        current.angle=(current.angle+current.speed*delta/1000)%360;
      }
      body.current?.setAttribute('transform',`rotate(${current.angle})`);
      if(working||turn.current||current.speed>.1)frame=requestAnimationFrame(draw);
    }
    function resume(){
      cancelAnimationFrame(frame);previous=0;
      if(motion.matches)turn.current=undefined;
      if(!motion.matches&&!document.hidden)frame=requestAnimationFrame(draw);
    }
    resume();motion.addEventListener('change',resume);document.addEventListener('visibilitychange',resume);
    return()=>{cancelAnimationFrame(frame);motion.removeEventListener('change',resume);document.removeEventListener('visibilitychange',resume);};
  },[working,mode]);
  useEffect(()=>{
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    let timer:ReturnType<typeof setTimeout>, index=0;
    const directions:(BloubGaze|undefined)[]=['left',undefined,'right','down',undefined];
    function look(){setLooking(directions[index++%directions.length]);timer=setTimeout(look,1700+(index%3)*280);}
    function resume(){clearTimeout(timer);setLooking(undefined);if(working&&!gaze&&!motion.matches&&!document.hidden)timer=setTimeout(look,900);}
    resume();motion.addEventListener('change',resume);document.addEventListener('visibilitychange',resume);
    return()=>{clearTimeout(timer);motion.removeEventListener('change',resume);document.removeEventListener('visibilitychange',resume);};
  },[working,gaze]);

  useLayoutEffect(() => {
    const element = svg.current;
    if (!element || !result || noticeStart === undefined) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const lifetime = notification.holdMs + notification.fadeMs;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout>;
    const hide = () => element.style.removeProperty("--notice-opacity");
    const draw = () => {
      const age = Math.max(0, Date.now() - noticeStart);
      if (age >= lifetime) { hide(); return; }
      const opacity = motion.matches ? 1 : Math.max(0, Math.min(1, age / 100, (lifetime - age) / notification.fadeMs));
      element.style.setProperty("--notice-opacity", String(opacity));
      element.style.setProperty("--notice-scale", String(motion.matches ? 1 : notificationPop(age)));
      if (motion.matches) timer = setTimeout(hide, lifetime - age);
      else if (age >= 450 && age < notification.holdMs) timer = setTimeout(draw, notification.holdMs - age);
      else frame = requestAnimationFrame(draw);
    };
    function updateMotion() {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      draw();
    }
    draw();
    motion.addEventListener("change", updateMotion);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      hide();
      element.style.removeProperty("--notice-scale");
      motion.removeEventListener("change", updateMotion);
    };
  }, [noticeStart, result]);

  useEffect(() => {
    if (!svg.current) return;
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    const lids = svg.current.querySelectorAll<SVGGElement>(".bloub-lid");
    const delays = blinkDelays();
    let timer: ReturnType<typeof setTimeout>;
    let animations: Animation[] = [];
    function schedule() {
      if (document.hidden || reducedMotion.matches) return;
      timer = setTimeout(() => {
        animations = Array.from(lids, lid => lid.animate(blink, {duration: 180}));
        schedule();
      }, delays.next().value);
    }
    function stop() {
      clearTimeout(timer);
      animations.forEach(animation => animation.cancel());
    }
    function visibilityChanged() { stop(); schedule(); }
    schedule();
    document.addEventListener("visibilitychange",visibilityChanged);
    reducedMotion.addEventListener("change",visibilityChanged);
    return () => {
      stop();
      document.removeEventListener("visibilitychange",visibilityChanged);
      reducedMotion.removeEventListener("change",visibilityChanged);
    };
  },[]);

  return (
    <svg ref={svg} className="bloub-avatar" viewBox="-140 -157 280 271"
      aria-hidden="true" focusable="false" data-detection-mode={mode} data-expression={expression} data-result={result} data-working={working || undefined}>
      <g className="bloub-flower" stroke="none">
          <g ref={body} className="bloub-rotation"><path className="bloub-body" d={flowerPath}/></g>
          {faceWithGaze(expression,gaze??(working && (expression==="rest" || expression==="settled")?looking:undefined)).map((eye, index) => (
            <g key={index} className="bloub-eye-position" style={{transform: `translate(${eye.x * .82}px, ${eye.y * .82}px)`}}>
              <g className="bloub-lid">
                <g className="bloub-eye-tilt" style={{transform: eye.matrix}}>
                  <path fill="var(--primary-foreground)" d={eye.path}/>
                </g>
              </g>
            </g>
          ))}
      </g>
      <g className="bloub-status" transform={`translate(${notification.x} ${notification.y})`}>
        {working && <g className="bloub-loading">
          {[-23, 0, 23].map(x => <circle key={x} cx={x} r="7.5"/>)}
        </g>}
        {result && <g className="bloub-notice">
          <ResultGlyph result={result}/>
        </g>}
      </g>
    </svg>
  );
}
