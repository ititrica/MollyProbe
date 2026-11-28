import { getLocale } from "./i18n";
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
  const data: any = await response.json().catch(() => ({error: '服务暂时不可用，请稍后重试。'}));
  if (!response.ok) throw new ApiError(data.error || `请求失败 (${response.status})`, response.status);
  return data as T;
}
export const json = (data: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(data) });
export const date = (value: string) => new Intl.DateTimeFormat(getLocale(), {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(new Date(value));
export const score = (value: number | null) => value === null ? '—' : Math.round(value).toString();
export function download(data: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
  const a=document.createElement('a'); a.href=url; a.download=filename; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}
