/** Fixed-origin, server-authenticated bridge for the separate admin and rank sites. */
export interface GatewayEnv {
  APP_SURFACE?: string;
  CORE_API_URL?: string;
  CORE_ACCESS_TOKEN?: string;
  SURFACE_GATEWAY_SECRET?: string;
  APP_PROBE_URL?: string;
  APP_ADMIN_URL?: string;
  APP_RANK_URL?: string;
  /** Loopback HTTP is permitted only in explicit automated tests. */
  APP_ENV?: string;
}

type Surface = 'admin' | 'rank';
const REQUEST_LIMIT = 64 * 1024;
const RESPONSE_LIMIT = 16 * 1024 * 1024;
const HEADER_LIMIT = 8192;
const TIMEOUT_MS = 30_000;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const REVIEW_PATH = new RegExp(`^/api/admin/runs/${UUID}/review$`, 'i');
const ADMIN_GET = new Set(['/api/application', '/api/config', '/api/packages', '/api/session', '/api/admin/overview', '/api/admin/probes']);
const RANK_GET = new Set(['/api/application', '/api/config', '/api/packages', '/api/leaderboard', '/api/status']);
const SESSION_COOKIE = 'molly_session';
const encoder = new TextEncoder();

class GatewayError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function errorResponse(status: number, message: string): Response {
  return Response.json({ error: message }, { status, headers: {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  } });
}

function originFromConfig(raw: string | undefined, testing: boolean): string {
  if (!raw) throw new GatewayError(503, '站点网关尚未配置。');
  let url: URL;
  try { url = new URL(raw); } catch { throw new GatewayError(503, '站点网关配置无效。'); }
  const loopback = testing && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')
    || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
    || (!loopback && (url.port && url.port !== '443'))
    || (!loopback && (!url.hostname.includes('.') || /^\d+(?:\.\d+)*$/.test(url.hostname) || url.hostname.includes(':')
      || /(?:^|\.)(?:localhost|local|internal|lan|test|invalid|onion|home|arpa)$/.test(url.hostname)))) {
    throw new GatewayError(503, '站点网关配置无效。');
  }
  return url.origin;
}

function allowed(surface: Surface, method: string, path: string): boolean {
  if (surface === 'rank') return method === 'GET' && RANK_GET.has(path);
  if (method === 'GET') return ADMIN_GET.has(path);
  if (method === 'POST') return path === '/api/admin/login' || path === '/api/admin/logout' || path === '/api/admin/password' || REVIEW_PATH.test(path);
  return method === 'PUT' && path === '/api/admin/config';
}

function boundedHeader(headers: Headers, name: string, limit = HEADER_LIMIT): string | null {
  const value = headers.get(name);
  if (value !== null && (encoder.encode(value).length > limit || /[\r\n\x00]/.test(value))) {
    throw new GatewayError(431, '请求头超过允许范围。');
  }
  return value;
}

function sessionCookieOnly(raw: string | null): string | null {
  if (!raw) return null;
  const sessions = raw.split(';').map(part => part.trim()).filter(part => {
    const equals = part.indexOf('=');
    return equals > 0 && part.slice(0, equals).trim() === SESSION_COOKIE;
  });
  if (sessions.length > 1) throw new GatewayError(400, '请求包含重复的会话 Cookie。');
  return sessions[0] || null;
}

async function readBounded(stream: ReadableStream<Uint8Array> | null, limit: number, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    if (signal.aborted) throw signal.reason;
    while (true) {
      const { value, done } = await reader.read();
      if (signal.aborted) throw signal.reason;
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new GatewayError(limit === REQUEST_LIMIT ? 413 : 502,
          limit === REQUEST_LIMIT ? '请求内容超过 64 KiB 限制。' : '核心服务响应超过网关大小限制。');
      }
      chunks.push(value);
    }
  } finally { signal.removeEventListener('abort', abort); reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function configuredSecret(value: string | undefined, minimum: number, maximum = HEADER_LIMIT): string {
  if (!value || value.length < minimum || value.length > maximum || /[\s\x00-\x1f\x7f]/.test(value)) {
    throw new GatewayError(503, '站点网关凭据尚未配置或格式无效。');
  }
  return value;
}

/**
 * Browser headers never select the upstream, surface, authorization, or identity.
 * Every forwarded request goes to one configured core origin, without redirects.
 * The core independently verifies the surface secret, origin, and route allowlist.
 */
export async function forwardGateway(request: Request, env: GatewayEnv): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, TIMEOUT_MS);
  const clientAbort = () => controller.abort();
  request.signal.addEventListener('abort', clientAbort, { once: true });
  try {
    if (request.signal.aborted) controller.abort();
    if (env.APP_SURFACE !== 'admin' && env.APP_SURFACE !== 'rank') throw new GatewayError(503, '此站点未启用网关入口。');
    const surface = env.APP_SURFACE;
    const testing = env.APP_ENV === 'test';
    const coreOrigin = originFromConfig(env.CORE_API_URL, testing);
    const publicOrigin = originFromConfig(surface === 'admin' ? env.APP_ADMIN_URL : env.APP_RANK_URL, testing);
    if (coreOrigin === publicOrigin) throw new GatewayError(503, '网关入口不能同时作为核心服务地址。');
    const url = new URL(request.url);
    if (url.origin !== publicOrigin) throw new GatewayError(403, '请求站点与配置的入口不一致。');
    if (!allowed(surface, request.method, url.pathname)) throw new GatewayError(403, '此入口不允许执行该操作。');
    if (url.search.length > 4096) throw new GatewayError(414, '请求地址过长。');

    const origin = boundedHeader(request.headers, 'origin', 2048);
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    // A missing browser Origin is allowed only for a read, before adding the
    // trusted configured origin needed by the core's gateway verification.
    if ((mutating && !origin) || (origin && origin !== publicOrigin)) {
      throw new GatewayError(403, '请求来源校验失败，请从当前站点操作。');
    }
    const fetchSite = boundedHeader(request.headers, 'sec-fetch-site', 32);
    if (fetchSite === 'cross-site') throw new GatewayError(403, '不允许跨站点调用此入口。');
    const contentType = boundedHeader(request.headers, 'content-type', 256);
    if (mutating && !/^application\/json(?:\s*;|$)/i.test(contentType || '')) throw new GatewayError(415, '请求必须使用 JSON。');
    const declaredLength = request.headers.get('content-length');
    if (declaredLength && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > REQUEST_LIMIT)) {
      throw new GatewayError(413, '请求内容超过 64 KiB 限制。');
    }
    const cookie = sessionCookieOnly(boundedHeader(request.headers, 'cookie'));
    const token = configuredSecret(env.CORE_ACCESS_TOKEN, 16);
    const secret = configuredSecret(env.SURFACE_GATEWAY_SECRET, 32, 256);
    const headers = new Headers({
      'Origin': origin || publicOrigin,
      'OAI-Sites-Authorization': `Bearer ${token}`,
      'x-mollyprobe-gateway-secret': secret,
      'x-mollyprobe-surface': surface,
      'Accept': 'application/json',
    });
    if (cookie) headers.set('Cookie', cookie);
    if (contentType) headers.set('Content-Type', contentType);
    const body = mutating ? await readBounded(request.body, REQUEST_LIMIT, controller.signal) : undefined;
    const target = new URL(url.pathname + url.search, coreOrigin);
    const upstream = await fetch(target, { method: request.method, headers,
      body, redirect: 'manual', signal: controller.signal });
    if (upstream.status >= 300 && upstream.status < 400) {
      await upstream.body?.cancel();
      throw new GatewayError(502, '核心服务返回重定向，网关已拒绝转发。');
    }
    const bytes = await readBounded(upstream.body, RESPONSE_LIMIT, controller.signal);
    const text = new TextDecoder().decode(bytes);
    // Defense in depth: an accidentally echoed server credential is never sent
    // to the browser, including in a core error or Set-Cookie value.
    let decodedJson = '';
    try { decodedJson = JSON.stringify(JSON.parse(text)); } catch { /* Non-JSON errors still receive the literal credential check. */ }
    if ([text, decodedJson].some(value => value.includes(token) || value.includes(secret))) {
      throw new GatewayError(502, '核心服务响应未通过凭据保护检查。');
    }
    const responseHeaders = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const responseType = upstream.headers.get('content-type');
    if (responseType && (responseType.length > 256 || responseType.includes(token) || responseType.includes(secret))) {
      throw new GatewayError(502, '核心服务响应头未通过凭据保护检查。');
    }
    if (responseType) responseHeaders.set('Content-Type', responseType);
    const cookies = upstream.headers.getSetCookie();
    let cookieBytes = 0;
    for (const setCookie of cookies) {
      // Sites/Cloudflare may add their own Domain-scoped cookies. They belong to
      // the hosting layer, not this application, and must neither be forwarded
      // to another surface nor make an otherwise valid core response fail.
      const equals = setCookie.indexOf('=');
      if (equals <= 0 || setCookie.slice(0, equals).trim() !== SESSION_COOKIE) continue;
      cookieBytes += encoder.encode(setCookie).length;
      if (cookieBytes > HEADER_LIMIT || setCookie.includes(token) || setCookie.includes(secret)
        || /(?:^|;)\s*Domain\s*=/i.test(setCookie)) throw new GatewayError(502, '核心服务会话响应不符合网关约定。');
      responseHeaders.append('Set-Cookie', setCookie);
    }
    const noBody = [204, 205, 304].includes(upstream.status);
    return new Response(noBody ? null : bytes, { status: upstream.status, headers: responseHeaders });
  } catch (error) {
    if (error instanceof GatewayError) return errorResponse(error.status, error.message);
    return errorResponse(timedOut ? 504 : 502, timedOut ? '核心服务响应超时，请稍后重试。' : '核心服务暂时无法连接，请稍后重试。');
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener('abort', clientAbort);
  }
}
