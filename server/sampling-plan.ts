import type { Probe, ProbeResult } from '../shared/types';
import type { DetectionMode } from '../shared/jobs';
/** Dependency metadata is part of the versioned plan; completed requests are
 * indexed by ID so out-of-order completion never skips or repeats a request. */
type SampleJob={mode:DetectionMode;parallel?:boolean;probes:Probe[];results:ProbeResult[]};
export function nextSampleBatch(job:SampleJob,inFlight:ReadonlySet<number>=new Set()):number[] {
  const settled=new Set(job.results.map(r=>r.probeId)),limit=job.parallel===false?1:job.mode==='quick'?3:5;
  const available=limit-inFlight.size;
  if(available<=0)return [];
  const ready:number[]=[];
  for(const [index,probe] of job.probes.entries()) {
    if(inFlight.has(index)||settled.has(probe.id)||!(probe.dependsOn??[]).every(id=>settled.has(id)))continue;
    ready.push(index);if(ready.length===available)break;
  }
  return ready;
}

/** Refill each free slot immediately. Bound admissions to 30 seconds per alarm;
 * drain already-started calls before checkpointing/releasing the queue lease.
 * This leaves room for three 120-second attempts below the 9-minute watchdog. */
export async function runSampleWindow(job:SampleJob,sample:(index:number)=>Promise<void>,signal:AbortSignal,
  options:{windowMs?:number;now?:()=>number}={}) {
  const now=options.now??Date.now,deadline=now()+(options.windowMs??30_000);
  const active=new Map<number,Promise<void>>();let started=0;
  try {
    while(true) {
      if(!signal.aborted&&now()<deadline)for(const index of nextSampleBatch(job,new Set(active.keys()))) {
        // Deferring to a microtask lets every selected index be reserved first.
        const work=Promise.resolve().then(()=>signal.aborted?undefined:sample(index)).finally(()=>active.delete(index));
        active.set(index,work);started++;
      }
      if(!active.size)break;
      await Promise.race(active.values());
    }
  } finally {
    // Never leave paid in-flight calls detached if one callback fails.
    await Promise.allSettled(active.values());
  }
  return started;
}
