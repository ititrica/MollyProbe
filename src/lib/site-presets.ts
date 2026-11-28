export interface SitePreset {
  name: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
  model: string;
}
const storageKey = 'mollyprobe.site-presets.v1';

export function readPresets(): SitePreset[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return Array.isArray(data) ? data.filter(p => p && ['name','baseUrl','apiKey','model'].every(k => typeof p[k] === 'string')
      && Array.isArray(p.models) && p.models.every((m: unknown) => typeof m === 'string')) : [];
  } catch { return []; }
}
export function writePresets(presets: SitePreset[]) {
  localStorage.setItem(storageKey, JSON.stringify(presets));
}
