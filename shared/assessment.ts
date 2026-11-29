import { recognitionResult, type HistoryResult } from './jobs';
import type { Run } from './types';

export const assessmentVersion = 'dual-core-aig-gsm8k-v1';
export type IntelligenceResult = 'pass' | 'fail' | 'insufficient';
export interface DetectionAssessment {
  version: typeof assessmentVersion | 'dual-core-v1';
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

export function assessDetection(run:Pick<Run,'fingerprint'|'aig'>):DetectionAssessment {
  const fp=run.fingerprint;
  const identity=run.aig?.identityStatus??recognitionResult(fp?.verdict,fp?.model,fp?.valid_samples);
  const d=run.aig?.intelligence;
  const complete=!!d&&d.status!=='insufficient'&&d.total===20&&d.graded===20&&Number.isInteger(d.passed)&&d.passed>=0&&d.passed<=d.total;
  const intelligenceScore=complete?100*d.passed/d.total:null;
  // MollyProbe's 80% gate on a fixed 20-question GSM8K subset; neither an
  // upstream Tencent threshold nor a claim of degradation against an official API.
  const intelligence:IntelligenceResult=intelligenceScore===null?'insufficient':intelligenceScore>=80?'pass':'fail';
  return {version:assessmentVersion,identity,intelligence,intelligenceScore,overall:combineCoreResults(identity,intelligence)};
}
