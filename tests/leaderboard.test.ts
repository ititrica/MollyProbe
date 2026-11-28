import { describe, expect, it } from 'vitest';
import { sampleSuccessRate } from '../server/leaderboard';
import type { ProbeResult, Run } from '../shared/types';

const record = (statuses: ProbeResult['status'][], attempts?: number[]): Pick<Run, 'results' | 'sampling'> => ({
  results: statuses.map((status, index) => ({
    probeId: `sample-${index}`, name: `样本 ${index + 1}`, category: 'consistency', status,
    response: '', expected: '', passed: status === 'passed', latencyMs: 100,
    inputTokens: null, outputTokens: null, reportedModel: null,
  })),
  sampling: attempts?.map((attempt, index) => ({ name: `样本 ${index + 1}`, state: 'done', attempt, received: 1 })),
});

describe('leaderboard request metrics', () => {
  it('includes retries instead of counting only the final successful responses', () => {
    expect(sampleSuccessRate([record(['observed', 'observed', 'observed'], [3, 1, 1])])).toBe(60);
  });
  it('separates request availability from whether a model passes a check', () => {
    expect(sampleSuccessRate([record(['passed', 'failed', 'observed', 'error', 'unknown'], [1, 1, 1, 3, 1])])).toBeCloseTo(300 / 7);
  });
  it('weights request counts across reports and supports legacy saved requests', () => {
    expect(sampleSuccessRate([record(['observed'], [3]), record(['passed', 'failed', 'observed'])])).toBeCloseTo(400 / 6);
    expect(sampleSuccessRate([])).toBeNull();
  });
});
