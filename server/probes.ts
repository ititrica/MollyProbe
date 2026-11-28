import type { ProbeResult, FingerprintSummary } from '../shared/types';

export async function digest(text: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), x => x.toString(16).padStart(2, '0')).join('');
}
/** Operational metrics only. Identity evidence is calculated by the licensed upstream fingerprint engine. */
export function summarize(results: ProbeResult[], total: number, requestedModel: string, fingerprint?: FingerprintSummary) {
  const finished = results.length === total;
  const actual = results.filter(r => ['observed', 'passed', 'failed'].includes(r.status));
  const observedModels = actual.map(r => r.reportedModel).filter((v): v is string => !!v);
  const knownUsage = actual.length > 0 && actual.every(r => r.inputTokens !== null && r.outputTokens !== null);
  return {
    capabilityScore: null,
    consistencyScore: fingerprint?.claimed_model && fingerprint.valid_samples > 0 && fingerprint.matches[fingerprint.claimed_model] !== undefined ? Math.round(fingerprint.matches[fingerprint.claimed_model] * 1000) / 10 : null,
    averageLatencyMs: actual.length ? Math.round(actual.reduce((s, r) => s + r.latencyMs, 0) / actual.length) : null,
    inputTokens: knownUsage ? actual.reduce((s, r) => s + r.inputTokens!, 0) : null,
    outputTokens: knownUsage ? actual.reduce((s, r) => s + r.outputTokens!, 0) : null,
    modelMatch: observedModels.length ? observedModels.every(m => m === requestedModel) : null,
    evidence: !finished ? '采样尚未完成；当前指纹判断为阶段性结果。' : fingerprint?.verdict === 'match' ? '公开指纹库在当前采样配置下支持声明模型。匹配度不是模型身份的概率，也不是能力分或真实性保证。' : fingerprint?.verdict === 'mismatch' ? '响应分布更接近公开库中的其他候选；模型版本、传输协议、路由与参数均可能影响结果，需要复测。' : '现有样本未达到公开指纹库的判定条件，证据不足。未进行能力或降智测评。',
  };
}
