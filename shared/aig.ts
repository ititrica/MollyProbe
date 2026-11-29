export interface AigCheck {
  name: string; passed: boolean | null; detail: string; weight?: number; critical?: boolean;
}
export interface AigSummary {
  identityPolicy?: {version:string;minimumConfidence:number;minimumLead:number;confidence:number;lead:number;dominant:boolean};
  version: string;
  identityStatus: import('./jobs').HistoryResult;
  pamela: { models: number; cells: number; plannedCells: number; invalid: number; claimedCovered?:boolean; ranked: {model: string; divergence: number; cells: number}[] };
  intelligence: { benchmark: string; passed: number; total: number; graded: number; score: number | null; status: 'pass'|'fail'|'insufficient' };
  audit: { risk: number; checks: AigCheck[] };
  signature: { score: number | null; verdict: 'native'|'suspect'|'proxy'|'unavailable'; checks: AigCheck[] };
}
