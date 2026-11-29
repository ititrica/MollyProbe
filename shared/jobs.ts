export type DetectionMode = 'quick' | 'advanced' | 'full';
export const detectionNames = { quick: '快速检测', advanced: '高级测试', full: '完整测试' } as const;
export const jobStates = { queued: '排队中', running: '检测中', pausing: '正在暂停', completed: '已完成', failed: '检测失败', cancelled: '已停止' } as const;
export type JobState = keyof typeof jobStates;
export const historyResults = { match: '相符', mismatch: '不相符', suspected: '疑似', insufficient: '数据不足' } as const;
export type HistoryResult = keyof typeof historyResults;
export function recognitionResult(verdict: string | undefined | null, candidate: string | undefined | null, valid: number | undefined | null): HistoryResult {
  if (!valid || valid < 1) return 'insufficient';
  if (verdict === 'match' || verdict === 'mismatch') return verdict;
  return candidate ? 'suspected' : 'insufficient';
}
export interface HistoryEntry {
  id: string;
  own: boolean;
  address: string;
  model: string;
  state: JobState;
  result: HistoryResult;
  time: string;
}

/** Old full plans were the eleven-check advanced suite. Never reinterpret them as the new benchmark. */
export function restoreJobMode(run: {mode?:DetectionMode;suiteVersion:string}) {
  if(run.mode==='full'&&!run.suiteVersion.includes('+bazaar-full-')&&!run.suiteVersion.startsWith('llmprobe-')&&!run.suiteVersion.startsWith('aig-'))run.mode='advanced';
}
