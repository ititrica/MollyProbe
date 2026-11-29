import type { FingerprintPackageInfo, FingerprintSummary, FingerprintTier, Probe, Run } from '../shared/types';
import bank from './vendor/lm-detector/bank.json';
import weights from './vendor/lm-detector/shared_detector.bin';
import { analyzeSharedOutputs, decodeDetector, generateChallenges, parseNumbers } from './vendor/lm-detector/core.mjs';
import { referenceFor } from '../shared/lm-identity';
import { AppError } from './security';

export const bankId = 'ikaleio/lm-detector';
const sourceUrl = 'https://github.com/Ikaleio/lm-detector/tree/' + bank.commit;
export const lmPackage: FingerprintPackageInfo = {
  id: bankId, name: 'LM Fingerprint Detector', version: bank.commit.slice(0, 12),
  protocol: 'auto', mode: '数字指纹', description: '公开数字指纹参考库',
  models: bank.models.map(m => ({ id: m.id, name: m.display_name, requestModel: m.id, referenceOnly: false })),
  tiers: { low: 1, medium: 2, high: 3 }, sourceUrl, license: 'MIT',
  validationNote: '三条有效回答可计算库内置信度。', contentHash: bank.sha256,
};
export const lmVersion = (tier: FingerprintTier) => bankId + '@' + lmPackage.version + ':' + tier;

function comparison(claimed: string | null | undefined, candidate: string | null, valid: number, calibrated: boolean): FingerprintSummary['verdict'] {
  if (!claimed || !candidate || valid !== 3 || !calibrated) return 'insufficient';
  return claimed === candidate ? 'match' : 'mismatch';
}

export function pinnedLmVersion(version: string) {
  return version.startsWith(bankId + '@' + lmPackage.version + ':');
}

// Older records already contain the calibrated ranking. Resolve the missing identity
// against that same bank without changing the stored samples or issuing another request.
export function restoreLmComparison(run: Run) {
  if (run.packageId !== bankId || run.claimedModel || !pinnedLmVersion(run.suiteVersion)) return;
  const claimed = referenceFor(run.model);
  if (!claimed) return;
  run.claimedModel = claimed;
  const fp = run.fingerprint;
  if (!fp || fp.claimed_model) return;
  fp.claimed_model = claimed;
  fp.verdict = comparison(claimed, fp.model, fp.valid_samples, fp.model !== null && fp.matches[fp.model] != null);
  fp.quality_status = fp.verdict === 'insufficient' ? 'insufficient' : 'sufficient';
  run.consistencyScore = fp.matches[claimed] == null ? null : Math.round(fp.matches[claimed] * 1000) / 10;
  run.evidence = fp.reasons.join(' ');
}

export function lmPlan(tier: FingerprintTier): Probe[] {
  return generateChallenges(lmPackage.tiers[tier]).map((c, index) => ({
    id: c.id, cellId: c.id, packageId: bankId, name: '数组样本 ' + (index + 1), category: 'consistency',
    description: lmPackage.name, prompt: c.prompt, system: '', expected: '', checker: 'fingerprint',
    parameters: { expected_count: c.expected_count }, enabled: true, quick: true, sourceUrl,
  }));
}

let artifact: object | undefined;
export function lmScore(run: Run & {probes: Probe[]}): FingerprintSummary {
  if (!run.tier || run.suiteVersion !== lmVersion(run.tier)) throw new AppError('此记录使用其他版本的参考库，请新建检测。', 422);
  const outputs = run.probes.map((probe, index) => {
    const expected = Number(probe.parameters?.expected_count);
    const result = run.results[index];
    const raw = result?.status === 'observed' ? result.response : '';
    const numbers = parseNumbers(raw);
    // Match the upstream SDK's relaxed input preparation, preserving the original evidence.
    const text = numbers.length > expected ? numbers.slice(0, expected).join(', ') : raw;
    return { expected_count: expected, text };
  });
  artifact ??= decodeDetector(new Uint8Array(weights));
  const a = analyzeSharedOutputs(outputs, bank, artifact, { allowPartial: true });
  const claimed = run.claimedModel ?? referenceFor(run.model);
  const verdict = comparison(claimed, a.prediction, a.used_outputs, a.results[0]?.probability != null);
  return {
    verdict,
    model: a.prediction || null, claimed_model: claimed ?? null,
    ranking: a.results.map(r => r.model),
    matches: Object.fromEntries(a.results.flatMap(r => r.probability == null ? [] : [[r.model,r.probability]])),
    thresholds: {}, reasons: [a.evidence.reason], valid_samples: a.used_outputs,
    planned_samples: outputs.length, partial_samples: a.used_outputs < 3,
    quality_status: verdict === 'insufficient' ? 'insufficient' : 'sufficient', scoring_version: a.method,
  };
}
