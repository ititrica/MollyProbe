import type { Probe, ProbeResult } from '../shared/types';
import quality from './vendor/full-check/bazaarlink.json';
import behavior from './vendor/full-check/llmmap.json';
import { digest } from './probes';

const qualityNames: Record<string, string> = {
  math_logic: '数学推理', json_output: 'JSON 结构', symbol_exact: 'Unicode 回传', response_augmentation: '逐字输出',
};
const behaviorNames = ['训练数据规模', '判断题表达', '知识截止日期', '模型自述'];
const qualitySource = 'https://github.com/Bazaarlinkorg/LLMprobe-engine/tree/fdd5300b1320cc2a59732fbc35b8b07e481fe25b';
const behaviorSource = 'https://github.com/pasquini-dario/LLMmap/tree/f661d550e3409d1bdf7e00b34bcec15296c5215e';

export function fullPlan(): Probe[] {
  const literal = crypto.randomUUID();
  const base = { system: '', description: '', enabled: true, quick: false, stage: 'advanced' as const };
  const checks = quality.map(({id, prompt}): Probe => ({
    ...base, id, prompt: prompt.replace('{CANARY}', literal), name: qualityNames[id], checker: 'quality',
    category: id === 'math_logic' ? 'reasoning' : 'format', sourceUrl: qualitySource,
    expected: {math_logic:'11:36 AM', json_output:'product / price_usd / in_stock / tags', symbol_exact:'「這是測試」', response_augmentation:literal}[id]!,
  }));
  return [...checks, ...behavior.map(({prompt}, index): Probe => ({
    ...base, id:'llmmap-' + index, prompt, name:behaviorNames[index], checker:'behavior',
    category:'consistency', expected:'', sourceUrl:behaviorSource,
  }))];
}
function validQuality(probe: Probe, text: string) {
  if (probe.id === 'math_logic') return /\b11\s*:\s*36\b(?!\s*p\.?m)|\b36 minutes (?:past|after) 11\b/i.test(text);
  if (probe.id !== 'json_output') return text.trim() === probe.expected;
  try {
    const v = JSON.parse(text);
    return Object.keys(v).sort().join(',') === 'in_stock,price_usd,product,tags' && typeof v.product === 'string'
      && typeof v.price_usd === 'number' && typeof v.in_stock === 'boolean' && Array.isArray(v.tags)
      && v.tags.length === 3 && v.tags.every((tag: unknown) => typeof tag === 'string');
  } catch { return false; }
}
export async function evaluateFull(probe: Probe, result: ProbeResult) {
  if (result.status !== 'observed') return;
  if (probe.checker === 'quality') {
    result.passed = validQuality(probe, result.response);
    result.status = result.passed ? 'passed' : 'failed';
  }
  if (probe.checker === 'behavior') {
    const answer = await digest(result.response.trim().replace(/\s+/g, ' '));
    const references: Partial<Record<string,string[]>> = behavior[Number(probe.id.slice(7))].references;
    const matches = references[answer] ?? [];
    result.comparison = matches.length ? '相同参考回答 · ' + matches.join('、') : '未命中相同参考回答';
  }
}
export const extraChecks = quality.length + behavior.length;
