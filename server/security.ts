export class AppError extends Error { constructor(message: string, public status = 400) { super(message); } }
export class SamplingLimitError extends AppError {
  constructor() { super('检测服务达到单次请求上限，检测已停止，请重新提交。', 503); }
}
export function rethrowSamplingLimit(error: unknown): void {
  if (error instanceof SamplingLimitError) throw error;
  if (error instanceof Error && /too many (?:subrequests|api requests)|subrequest limit|exceeded.*subrequest/i.test(error.message)) throw new SamplingLimitError();
}
export function normalizeBaseUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw); } catch { throw new AppError('请输入完整的 HTTPS API 地址。'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (url.port && url.port !== '443')) throw new AppError('API 地址必须为公共 HTTPS 地址，不能包含账号、查询参数、片段或非 443 端口。');
  const h = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])$/.test(h) || !h.includes('.') || h.includes('..') || /^\d+(?:\.\d+)*$/.test(h) || /\.(?:localhost|local|internal|lan|test|invalid|onion|home|arpa)$/.test(h) || h === 'localhost' || h.endsWith('.localhost') || h.includes(':') || h.startsWith('[')) throw new AppError('不允许本地地址、IP 地址或内部网络域名。');
  url.hostname = h;
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}
export function isPublicAddress(address: string): boolean {
  const ip = address.toLowerCase();
  if (ip.includes(':')) {
    if (ip.startsWith('::ffff:')) return false;
    // Restrict IPv6 to global unicast 2000::/3, excluding documentation, tunnel and special-use ranges.
    if (!/^[23][0-9a-f]{3}:/.test(ip)) return false;
    const first = parseInt(ip.split(':')[0], 16); const second = parseInt(ip.split(':')[1] || '0', 16);
    if (first === 0x2002 || first === 0x3fff || (first === 0x2001 && (second <= 0x1ff || second === 0xdb8))) return false;
    return true;
  }
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(x => !Number.isInteger(x) || x < 0 || x > 255)) return false;
  const [a, b, c] = p;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
}
export async function validatePublicUrl(raw: string, fetcher: typeof fetch = fetch): Promise<string> {
  const normalized = normalizeBaseUrl(raw);
  const host = new URL(normalized).hostname;
  let records: string[] = [];
  try {
    const answers = await Promise.all(['A', 'AAAA'].map(async type => {
      const response = await fetcher(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000), redirect: 'manual' });
      if (!response.ok) throw new Error('DNS failure');
      const data = await response.json() as { Status?: number; Answer?: { type: number; data: string }[] };
      if (data.Status !== 0 && data.Status !== 3) throw new Error('DNS failure');
      return (data.Answer || []).filter(r => r.type === 1 || r.type === 28).map(r => r.data);
    }));
    records = answers.flat();
  } catch (error) { rethrowSamplingLimit(error); throw new AppError('无法安全解析该 API 域名，请检查域名后重试。', 422); }
  if (!records.length || records.some(r => !isPublicAddress(r))) throw new AppError('API 域名未解析到允许的公网地址。', 422);
  return normalized;
}
export type PublicUrlValidator = (raw: string) => Promise<string>;
/** One queue alarm only: coalesce A/AAAA checks for concurrent samples and
 * retries. A new alarm creates a fresh scope and checks DNS again. Never keep
 * this cache on the Durable Object or share it across jobs/invocations. */
export function createUrlValidationScope(fetcher: typeof fetch = fetch): PublicUrlValidator {
  const pending = new Map<string, Promise<string>>();
  return raw => {
    const normalized = normalizeBaseUrl(raw);
    let validation = pending.get(normalized);
    if (!validation) {
      validation = validatePublicUrl(normalized, fetcher);
      pending.set(normalized, validation);
    }
    return validation;
  };
}
export async function boundedJson(response: Response, limit = 262144): Promise<any> {
  if (Number(response.headers.get('content-length')) > limit) throw new AppError('上游响应超过大小限制。', 502);
  if (!response.body) throw new AppError('上游返回空响应。', 502);
  const reader = response.body.getReader(); let size = 0; const chunks: Uint8Array[] = [];
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > limit) { await reader.cancel(); throw new AppError('上游响应超过大小限制。', 502); } chunks.push(value); }
  } finally { reader.releaseLock(); }
  const joined = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(joined)); } catch { throw new AppError('上游没有返回有效 JSON。', 502); }
}
export function maskSecret(text: string, secret: string): string { return secret ? text.split(secret).join('[REDACTED]') : text; }
