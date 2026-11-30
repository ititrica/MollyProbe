import { engineStages, type ProbeStage } from './detection-plan';
import type { Probe, ProbeResult, Run, SampleProgress } from './types';

export const testResultNames = {
  pending: '等待测试', running: '检测中', stopped: '已停止',
  observed: '已采集', passed: '通过', failed: '未通过',
  insufficient: '数据不足', error: '采样失败', skipped: '不适用',
} as const;
export interface TestResult {
  id: string; name: string; stage?: ProbeStage;
  status: keyof typeof testResultNames;
  completed: number; total: number; passed: number; failed: number;
  errors: number; skipped: number; attempts: number; successful: number; retried: number;
  averageLatencyMs: number | null;
}
type Source = Run & { probes?: Probe[]; baselineResults?: unknown };
const legacyStages: Partial<Record<ProbeStage, string>> = {
  knowledge: '固有知识探针', capability: '能力差异探针', v3h: '分布指纹',
  security: '安全性检查', submodel: '子模型识别', behavior: '行为扩展指纹',
  quality: '模型质量', multimodal: '多模态', advanced: '综合检测', full: '综合检测',
};
function inferStage(id: string): ProbeStage | undefined {
  if (id.startsWith('pamela:')) return 'distribution';
  if (id.startsWith('gsm8k:')) return 'intelligence';
  if (id.startsWith('aig-signature:')) return 'signature';
  if (['aig:identity', 'aig:glitch_fingerprint'].includes(id)) return 'identity';
  if (id === 'aig:context_canary') return 'context';
  if (id.startsWith('aig:')) return 'integrity';
}

/** Aggregate measured outcomes, never retain prompts, raw answers or transport payloads. */
export function summarizeTests(run: Source): TestResult[] {
  if (run.reportStorageVersion === 1 && run.testResults) return run.testResults.map(item =>
    run.status === 'cancelled' && ['pending','running'].includes(item.status) ? {...item,status:'stopped'} : item);
  const results = new Map(run.results.map(result => [result.probeId, result]));
  const plan = run.probes?.length ? run.probes : run.results.map((result, index) => ({
    id: result.probeId, name: result.name, stage: run.sampling?.[index]?.stage ?? inferStage(result.probeId),
  }));
  const groups = new Map<string, { summary: TestResult; results: ProbeResult[]; active: boolean }>();
  const terminal = run.status === 'completed' || run.status === 'cancelled';
  plan.forEach((probe, index) => {
    const stage = probe.stage ?? inferStage(probe.id);
    const individual = !stage || stage === 'random';
    const id = individual ? probe.id : stage;
    const name = individual ? probe.name : engineStages[stage as keyof typeof engineStages] ?? legacyStages[stage] ?? probe.name;
    let group = groups.get(id);
    if (!group) {
      group = { summary: {id, name, stage, status: 'pending', completed: 0, total: 0,
        passed: 0, failed: 0, errors: 0, skipped: 0, attempts: 0, successful: 0, retried: 0, averageLatencyMs: null}, results: [], active: false };
      groups.set(id, group);
    }
    const item = group.summary, result = results.get(probe.id), progress = run.sampling?.[index];
    item.total++;
    group.active ||= !!progress && ['requesting', 'receiving', 'retrying'].includes(progress.state);
    if (!result) return;
    group.results.push(result);
    item.completed++;
    if (result.skipped) item.skipped++;
    else {
      item.attempts += Math.max(1, progress?.attempt ?? 1);
      item.retried += Number((progress?.attempt ?? 1) > 1);
      if (!['error', 'unknown'].includes(result.status)) item.successful++;
      item.passed += Number(result.status === 'passed');
      item.failed += Number(result.status === 'failed');
      item.errors += Number(result.status === 'error' || result.status === 'unknown');
    }
  });
  return [...groups.values()].map(({summary: item, results, active}) => {
    const timed = results.filter(result => !result.skipped && result.latencyMs > 0);
    item.averageLatencyMs = timed.length ? timed.reduce((sum, result) => sum + result.latencyMs, 0) / timed.length : null;
    if (item.completed < item.total) item.status = terminal ? 'stopped' : active || item.completed ? 'running' : 'pending';
    else if (item.skipped === item.total) item.status = 'skipped';
    else if (item.errors === item.total) item.status = 'error';
    else if (item.stage === 'intelligence' && run.aig) item.status = ({pass:'passed', fail:'failed', insufficient:'insufficient'} as const)[run.aig.intelligence.status];
    else if (item.stage === 'distribution') item.status = run.aig?.pamela.ranked.length ? 'observed' : 'insufficient';
    else if (item.errors) item.status = 'insufficient';
    else {
      const checks = results.flatMap(result => result.audit?.checks ?? []);
      if (item.failed || checks.some(check => check.passed === false)) item.status = 'failed';
      else if (checks.some(check => check.passed === null)) item.status = 'insufficient';
      else if (item.passed === item.total - item.skipped || checks.length) item.status = 'passed';
      else item.status = 'observed';
    }
    return item;
  });
}

/** Use the same projection at every persistence boundary and report endpoint.
 * Live progress contains counters only and is discarded when the task settles. */
export function compactReport(run: Source): Run {
  const { probes: _probes, baselineResults: _baseline, results: _results, sampling, ...report } = run;
  const terminal = run.status === 'completed' || run.status === 'cancelled';
  return {...report, reportStorageVersion: 1, results: [], testResults: summarizeTests(run),
    ...(!terminal && sampling ? {sampling} : {})};
}

export function reportProgressSamples(run: Run): SampleProgress[] | undefined {
  return run.sampling ?? run.testResults?.map(item => ({
    name: item.name, stage: item.stage,
    state: item.status === 'skipped' ? 'skipped' : item.completed < item.total ? 'stopped' : item.errors ? 'error' : 'done',
    attempt: 1, received: item.completed, expected: item.total,
  }));
}
