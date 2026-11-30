export type ApplicationSurface = 'probe' | 'admin' | 'rank';
export interface ApplicationConfig { surface: ApplicationSurface; urls: Record<ApplicationSurface, string>; }
export type Protocol = 'openai' | 'anthropic' | 'responses';
export type Suite = 'quick' | 'standard';
export type FingerprintTier = 'low' | 'medium' | 'high';
export interface FingerprintSummary { ranking?: string[]; verdict: 'match' | 'mismatch' | 'insufficient'; model: string | null; claimed_model: string | null; matches: Record<string, number>; thresholds: Record<string, number>; reasons: string[]; valid_samples: number; planned_samples: number; partial_samples: boolean; quality_status: string; scoring_version: string; }
export interface FingerprintPackageInfo { id: string; name: string; version: string; protocol: Protocol | 'auto'; mode: string; description: string; models: { id: string; name: string; requestModel: string; referenceOnly: boolean }[]; tiers: Record<FingerprintTier, number>; sourceUrl: string; license: string; validationNote: string; contentHash: string; }
export type RunStatus = 'ready' | 'running' | 'completed' | 'cancelled';
export type ReviewStatus = 'private' | 'pending' | 'approved' | 'rejected';
export type ProbeCategory = 'format' | 'reasoning' | 'instruction' | 'context' | 'consistency';
export interface Probe {
  id: string; name: string; category: ProbeCategory; description: string;
  prompt: string; system: string; expected: string; checker: 'fingerprint' | 'quality' | 'behavior' | 'bazaar' | 'aig' | 'gsm8k';
  stage?: import('./detection-plan').ProbeStage;
  benchmarkId?: string;
  dependsOn?: string[];
  neutral?: boolean;
  media?: { kind: 'image' | 'pdf'; dataB64: string; mediaType: string };
  cellId?: string; packageId?: string; sourceUrl?: string; effort?: string; parameters?: Record<string, unknown>; history?: unknown[];
  enabled: boolean; quick: boolean;
}
export interface ProbeResult {
  probeId: string; name: string; category: ProbeCategory;
  status: 'passed' | 'failed' | 'observed' | 'error' | 'unknown';
  cellId?: string;
  response: string; expected: string; passed: boolean; latencyMs: number;
  inputTokens: number | null; outputTokens: number | null;
  reportedModel: string | null; skipped?: boolean; error?: string; comparison?: string;
  audit?: { risk: number; checks: import('./aig').AigCheck[]; family?: string; normalized?: string; valid?: boolean };
  transport?: { protocol: Protocol; streamed: boolean; cache?: string; sse?: boolean; reasoning: boolean; channel?: string; ttftMs?: number; nativeRefusal?: boolean; truncated?: boolean; finish?: string;
    streamEvidence?: {frames:number;completed:boolean;jsonErrors:number;models:string[]}; headerNames?:string[] };
}
export const maxSampleAttempts = 3;
export interface SampleProgress {
  stage?: import('./detection-plan').ProbeStage;
  name: string;
  state: 'pending' | 'requesting' | 'receiving' | 'retrying' | 'done' | 'error' | 'stopped' | 'skipped';
  attempt: number;
  received: number;
  startedAt?: number;
  lastError?: string;
  expected?: number;
}
export interface Run {
  reportStorageVersion?: 1;
  testResults?: import('./report-summary').TestResult[];
  aig?: import('./aig').AigSummary;
  assessment?: import('./assessment').DetectionAssessment;
  parallel?: boolean;
  sampling?: SampleProgress[];
  mode?: import('./jobs').DetectionMode;
  queueState?: import('./jobs').JobState;
  queueError?: string;
  quality?: { passed: number; total: number };
  benchmark?: { version: string; low: number; high: number; graded: number; ungraded: number; observed: number; failedRequests: number };
  identity?: { engine: string; status: string; family: string | null; confidence: string; referenceModels: number; referenceStatus: string; referenceSnapshot?: {hash:string;fetchedAt:string};
    v3h: { policy: string | null; samples: number; abstained: boolean; strongPass: boolean; staleBaselines: string[] } | null;
    knowledge: { candidate: string | null; abstained: boolean }; degradation: { passed: number; total: number; status: 'healthy' | 'degraded' | 'failed' | 'insufficient' } };

  id: string; providerName: string; baseUrl: string; model: string; protocol: Protocol | 'auto';
  suite: Suite; suiteVersion: string; baselineId: string | null; baselineName: string | null;
  status: RunStatus; reviewStatus: ReviewStatus; reviewNote: string;
  createdAt: string; updatedAt: string; completedAt: string | null;
  total: number; completed: number; results: ProbeResult[];
  packageId?: string; tier?: FingerprintTier; claimedModel?: string; fingerprint?: FingerprintSummary;
  capabilityScore: number | null; consistencyScore: number | null;
  averageLatencyMs: number | null; inputTokens: number | null; outputTokens: number | null;
  modelMatch: boolean | null; evidence: string; locked: boolean;
}
export type RunProgress = Pick<Run, 'model' | 'completed' | 'completedAt' | 'total' | 'queueState' | 'queueError' | 'sampling' | 'parallel' | 'assessment' | 'testResults'> & {
  fingerprint?: Pick<FingerprintSummary, 'verdict' | 'model' | 'claimed_model' | 'valid_samples'>;
};
export interface Baseline {
  id: string; name: string; model: string; protocol: Protocol; suite: Suite; suiteVersion: string;
  source: string; createdAt: string; runId: string; sampleCount: number;
}
export interface CreateRunInput {
  providerName: string; baseUrl: string; model: string; protocol: Protocol; suite: Suite; baselineId?: string | null;
  packageId?: string; tier?: FingerprintTier; claimedModel?: string;
}
export interface Session { isAdmin: boolean; adminConfigured: boolean; identity: 'guest' | 'chatgpt'; }
export interface SiteConfig { siteName: string; announcement: string; minRankingSamples: number; probeCount: number; quickProbeCount: number; }
export interface LeaderboardEntry {
  id: string;
  siteUrl: string;
  fingerprintPassRate: number | null;
  intelligencePassRate: number | null;
  fingerprintSamples: number;
  intelligenceSamples: number;
  samples: number;
  matchRate: number;
  updatedAt: string;
}
export interface AdminOverview {
  totalRuns: number; completedRuns: number; pendingReviews: number; baselineCount: number;
  runs: Run[]; config: SiteConfig;
}
