import { recognitionResult, type HistoryResult } from './jobs';
import type { Run } from './types';

export const assessmentVersion = 'dual-core-v1';
export type IntelligenceResult = 'pass' | 'fail' | 'insufficient';
export interface DetectionAssessment {
  version: typeof assessmentVersion;
  identity: HistoryResult;
  intelligence: IntelligenceResult;
  intelligenceScore: number | null;
  overall: HistoryResult;
}
export const intelligenceNames = {pass:'通过',fail:'未通过',insufficient:'数据不足'} as const;

/** Both core dimensions have veto priority. Auxiliary checks cannot compensate
 * for a known mismatch; missing evidence is never counted as a pass. */
export function combineCoreResults(identity:HistoryResult,intelligence:IntelligenceResult):HistoryResult {
  if(identity==='mismatch'||intelligence==='fail')return 'mismatch';
  if(identity==='insufficient'||intelligence==='insufficient')return 'insufficient';
  return identity==='match'?'match':'suspected';
}

export function assessDetection(run:Pick<Run,'fingerprint'|'identity'>):DetectionAssessment {
  const fp=run.fingerprint;
  const identity=recognitionResult(fp?.verdict,fp?.model,fp?.valid_samples);
  const d=run.identity?.degradation;
  const complete=!!d&&d.status!=='insufficient'&&d.total===10&&Number.isInteger(d.passed)&&d.passed>=0&&d.passed<=d.total;
  const intelligenceScore=complete?100*d.passed/d.total:null;
  // Preserve the public Canary benchmark's 80% threshold. This is a benchmark
  // result, not proof of degradation against an unmeasured official endpoint.
  const intelligence:IntelligenceResult=intelligenceScore===null?'insufficient':intelligenceScore>=80?'pass':'fail';
  return {version:assessmentVersion,identity,intelligence,intelligenceScore,overall:combineCoreResults(identity,intelligence)};
}
