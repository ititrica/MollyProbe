import type { DetectionMode } from './jobs';

export const engineStages = {
  identity: '模型家族识别', security: '安全性', submodel: '子模型识别', behavior: '行为扩展指纹',
  quality: '模型质量', integrity: '接口完整性', multimodal: '多模态', signature: '签名验证',
} as const;
export type EngineStage = keyof typeof engineStages;
// Historical stage keys remain readable; stored runs are never reclassified in place.
export type ProbeStage = EngineStage | 'advanced' | 'full' | 'knowledge' | 'capability' | 'v3h' | 'intelligence' | 'context';
export const modeStages: Record<DetectionMode, EngineStage[]> = {
  quick: [], advanced: ['identity','submodel','behavior','quality'],
  full: ['identity','security','submodel','behavior','quality','integrity','multimodal','signature'],
};
