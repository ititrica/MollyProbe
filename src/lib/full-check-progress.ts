import type { DetectionMode } from '../../shared/jobs';
import type { RunProgress } from '../../shared/types';
import type { StatusMarkStatus } from '../components/StatusMark';

/** Count settled requests, never retries or interrupted requests. Legacy reports
 * have eight advanced checks after the three fingerprint samples. */
export function fullCheckProgress(mode:DetectionMode, run?:RunProgress, starting=false, stage:'advanced'|'full'='advanced'):{
  status:StatusMarkStatus; progress?:number;
} {
  if(mode==='quick'||stage==='full'&&mode!=='full')return {status:'skipped'};
  if(!run)return starting?{status:'running',progress:0}:{status:'pending'};
  const tagged=run.sampling?.some(s=>s.stage);
  const offset=stage==='advanced'?3:11;
  const total=tagged?run.sampling!.filter(s=>s.stage===stage).length:stage==='advanced'?Math.min(8,Math.max(0,run.total-3)):Math.max(0,run.total-11);
  const samples=tagged?run.sampling!.filter(s=>s.stage===stage):run.sampling?.slice(offset,offset+total)??[];
  const finished=run.sampling?samples.filter(s=>s.state==='done'||s.state==='error'||s.state==='skipped').length:Math.min(total,Math.max(0,run.completed-offset));
  const progress=total>0?Math.min(1,Math.max(0,finished/total)):0;
  if(progress===1)return {status:samples.some(s=>s.state==='error')?'failed':'done',progress};
  if(run.queueState==='cancelled')return {status:'cancelled',progress};
  if(run.queueState==='failed')return {status:'failed',progress};
  if(run.queueState==='completed')return {status:'failed',progress};
  return {status:run.queueState==='queued'?'pending':'running',progress};
}

/** Category progress is based on settled calls in this plan only. A retry does
 * not move the denominator, and later categories stay pending until started. */
export function stageProgress(stage: import('../../shared/detection-plan').EngineStage, run?:RunProgress):{
  status:StatusMarkStatus; progress?:number;
} {
  if (run?.testResults?.length && (!run.sampling?.length || ['completed','cancelled','failed'].includes(run.queueState ?? ''))) {
    const groups = run?.testResults?.filter(item => item.stage === stage) ?? [];
    if (groups.length) {
      const total = groups.reduce((sum, item) => sum + item.total, 0);
      const completed = groups.reduce((sum, item) => sum + item.completed, 0);
      const progress = total ? completed / total : 0;
      if (groups.every(item => item.status === 'skipped')) return {status:'skipped',progress};
      if (completed === total) return {status:groups.some(item => item.errors) ? 'failed' : 'done',progress};
      return {status:run?.queueState === 'failed' ? 'failed' : 'cancelled',progress};
    }
  }
  const samples=run?.sampling?.filter(s=>s.stage===stage)??[];
  if(!samples.length)return {status:'pending'};
  const settled=samples.filter(s=>s.state==='done'||s.state==='error'||s.state==='skipped').length;
  const progress=settled/samples.length;
  if(samples.every(s=>s.state==='skipped'))return {status:'skipped',progress:1};
  if(settled===samples.length)return {status:samples.some(s=>s.state==='error')?'failed':'done',progress:1};
  if(run?.queueState==='cancelled'||samples.some(s=>s.state==='stopped'))return {status:'cancelled',progress};
  if(run?.queueState==='failed')return {status:'failed',progress};
  const active=samples.some(s=>['requesting','receiving','retrying'].includes(s.state));
  return active||settled?{status:'running',progress}:{status:'pending'};
}
