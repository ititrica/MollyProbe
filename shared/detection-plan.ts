import type { DetectionMode } from './jobs';

export const engineStages = {
  identity: '模型身份识别', knowledge: '固有知识探针', capability: '能力差异探针',
  v3h: 'V3H 指纹', intelligence: '模型智力与降智', integrity: '接口与输出完整性',
  security: '安全性检查', context: '长上下文检查',
} as const;
export type EngineStage = keyof typeof engineStages;
export type ProbeStage = EngineStage | 'advanced' | 'full';
export const modeStages: Record<DetectionMode, EngineStage[]> = {
  quick: [],
  advanced: ['identity','knowledge','capability','v3h','intelligence'],
  full: ['identity','knowledge','capability','v3h','intelligence','integrity','security','context'],
};
