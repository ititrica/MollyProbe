import { publicAddress } from './site-address';
export { publicAddress } from './site-address';
import type { DetectionMode, HistoryEntry, HistoryResult, JobState } from '../shared/jobs';
import { recognitionResult } from '../shared/jobs';
import type { Probe, Run, SampleProgress } from '../shared/types';
import { bankId, lmPlan, lmScore, lmVersion, pinnedLmVersion } from './lm-bank';
import { referenceFor } from '../shared/lm-identity';
import { enginePlan, engineVersion, enginePackage } from './engine-plan';
import { engineIdentity, type EngineReferences } from './engine-identity';
import { summarizeBazaar } from './bazaar-check';
import { summarize } from './probes';
import { assessDetection } from '../shared/assessment';

export type StoredJob = Run & { probes: Probe[]; mode: DetectionMode };
export interface JobInput {id: string; mode: DetectionMode; model: string; baseUrl: string; providerName?: string; apiKey: string; parallel?: boolean}
export function pendingSamples(probes: Probe[]): SampleProgress[] {
  return probes.map(probe => ({
    name: probe.name, stage: probe.stage, state: 'pending', attempt: 0, received: 0,
    expected: probe.checker === 'fingerprint' ? Number(probe.parameters?.expected_count) : undefined,
  }));
}
export function newJob(input: JobInput): StoredJob {
  const quick=input.mode==='quick';
  const probes = quick ? lmPlan('high') : enginePlan(input.mode as 'advanced'|'full');
  const timestamp = new Date().toISOString();
  return { id:input.id, mode:input.mode, model:input.model, baseUrl:input.baseUrl,
    providerName:input.providerName || new URL(input.baseUrl).hostname, protocol:'auto', queueState:'queued',
    status:'ready', reviewStatus:'private', reviewNote:'', createdAt:timestamp, updatedAt:timestamp, completedAt:null,
    baselineId:null, baselineName:quick?'LM Fingerprint Detector':'LLMprobe-engine', packageId:quick?bankId:enginePackage, tier:quick?'high':undefined, claimedModel:quick?referenceFor(input.model):input.model,
    suite:input.mode === 'quick' ? 'quick' : 'standard', suiteVersion:quick?lmVersion('high'):engineVersion+'-'+input.mode,
    parallel: input.mode === 'quick' && (input.parallel ?? true), sampling:pendingSamples(probes),
    completed:0, total:probes.length, probes, results:[], locked:false, ...summarize([],probes.length,input.model) };
}
export function scoreJob(job: StoredJob, references?: EngineReferences) {
  const engine=job.packageId===enginePackage;
  const fingerprint = engine ? engineIdentity(job,references) : lmScore({...job, suiteVersion:lmVersion('high'), probes:job.probes.slice(0,3), results:job.results.slice(0,3)});
  Object.assign(job, summarize(job.results,job.total,job.model,fingerprint));
  job.claimedModel = fingerprint.claimed_model ?? undefined;
  job.fingerprint = fingerprint;
  job.evidence = fingerprint.reasons.join(' ');
  if (job.mode !== 'quick') {
    const graded = job.results.filter(r => r.status === 'passed' || r.status === 'failed');
    job.quality = {passed:graded.filter(r => r.passed).length, total:graded.length};
    if (graded.length && graded.length === job.probes.filter(p => p.checker === 'quality').length)
      job.capabilityScore = Math.round(100 * job.quality.passed / graded.length);
  }
  if (engine || job.mode === 'full') {
    job.benchmark = summarizeBazaar(job);
    if(engine)job.benchmark.version=engineVersion;
    job.capabilityScore = job.benchmark.ungraded ? null : job.benchmark.low;
  }
  if(engine) {
    job.assessment=assessDetection(job);
    job.capabilityScore=job.assessment.intelligenceScore;
  }
}

export { restoreJobMode } from '../shared/jobs';

export async function publicHistory(db: D1Database, sessionHash: string | null): Promise<HistoryEntry[]> {
  const {results} = await db.prepare(`SELECT id, model, suite_version, created_at, status, owner_id = (SELECT owner_id FROM sessions WHERE id=? AND expires_at>?) AS own,
    json_extract(data,'$.baseUrl') AS address, json_extract(data,'$.queueState') AS queueState,
    json_extract(data,'$.fingerprint.model') AS candidate, json_extract(data,'$.fingerprint.verdict') AS verdict,
    json_extract(data,'$.fingerprint.valid_samples') AS valid, json_extract(data,'$.fingerprint.claimed_model') AS claimed,
    json_extract(data,'$.assessment.overall') AS overall,
    json_extract(data, '$.fingerprint.matches."' || json_extract(data,'$.fingerprint.model') || '"') AS confidence
    FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 500`).bind(sessionHash,Date.now()).all<{
      id:string; own:number|null; model:string; created_at:string; status:Run['status']; address:string; queueState:JobState|null;
      suite_version:string; valid:number|null; claimed:string|null; confidence:number|null; candidate:string|null; verdict:string|null; overall:HistoryResult|null;
    }>();
  return results.map(row => {
    const state = row.queueState ?? ({ready:'queued',running:'running',completed:'completed',cancelled:'cancelled'} as const)[row.status];
    let result: HistoryResult = 'insufficient';
    if (state === 'completed') {
      let verdict = row.verdict;
      if (pinnedLmVersion(row.suite_version) && row.valid === 3 && row.confidence !== null && row.candidate) {
        const claimed = row.claimed ?? referenceFor(row.model);
        verdict = claimed ? (claimed === row.candidate ? 'match' : 'mismatch') : 'insufficient';
      }
      result = row.overall ?? recognitionResult(verdict, row.candidate, row.valid);
    }
    return {id:row.id,own:!!row.own,address:publicAddress(row.address),model:row.model,state,result,time:row.created_at};
  });
}
