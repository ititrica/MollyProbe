import type { DetectionMode } from './jobs';

export const engineStages = {
  random: '数组指纹', identity: '身份交叉核验', distribution: '多语言分布指纹', intelligence: '数学推理能力',
  integrity: '接口与内容审计', context: '上下文完整性', signature: '原生协议验证',
} as const;
export type EngineStage = keyof typeof engineStages;
// Historical stage keys remain readable; stored runs are never reclassified in place.
export type ProbeStage = EngineStage | 'advanced' | 'full' | 'knowledge' | 'capability' | 'v3h' | 'security' | 'submodel' | 'behavior' | 'quality' | 'multimodal';
export const modeStages: Record<DetectionMode, EngineStage[]> = {
  quick: [], advanced: ['random','identity','distribution','intelligence'],
  full: ['random','identity','distribution','intelligence','integrity','context','signature'],
};
