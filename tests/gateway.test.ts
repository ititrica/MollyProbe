import { afterEach, describe, expect, it, vi } from 'vitest';
import { forwardGateway, type GatewayEnv } from '../server/gateway';

const env: GatewayEnv = {
  APP_SURFACE: 'admin',
  CORE_API_URL: 'https://probe.molly.example',
  CORE_ACCESS_TOKEN: 'core-access-token-not-a-browser-credential',
  SURFACE_GATEWAY_SECRET: 'gateway-server-secret-with-at-least-32-characters',
  APP_PROBE_URL: 'https://probe.molly.example',
  APP_ADMIN_URL: 'https://admin.molly.example',
  APP_RANK_URL: 'https://rank.molly.example',
};
function request(path: string, init: RequestInit = {}, surface: 'admin' | 'rank' = 'admin'): Request {
  return new Request(`https://${surface}.molly.example${path}`, init);
}
function mutation(path: string, method = 'POST', body = '{}', extraHeaders: Record<string, string> = {}): Request {
  return request(path, { method, body, headers: { Origin: env.APP_ADMIN_URL!, 'Content-Type': 'application/json', ...extraHeaders } });
}
function mockCore(response = Response.json({ ok: true })) {
  const mock = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal('fetch', mock);
  return mock;
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('gateway request isolation', () => {
  it('injects only server credentials and never forwards client identity or authorization headers', async () => {
    const core = mockCore();
    const result = await forwardGateway(mutation('/api/admin/login', 'POST', '{"password":"owner-password"}', {
      Cookie: 'molly_session=browser-session', Authorization: 'Bearer attacker',
      'OAI-Sites-Authorization': 'Bearer attacker-site-token',
      'x-mollyprobe-gateway-secret': 'attacker-secret', 'x-mollyprobe-surface': 'probe',
      'oai-authenticated-user-id': 'attacker-admin', 'cf-connecting-ip': '1.2.3.4',
      'X-Forwarded-Host': 'attacker.example', 'X-Forwarded-Proto': 'http',
    }), env);
    expect(result.status).toBe(200);
    const [url, options] = core.mock.calls[0];
    expect(String(url)).toBe('https://probe.molly.example/api/admin/login');
    expect(options?.redirect).toBe('manual');
    const headers = new Headers(options?.headers);
    expect(headers.get('OAI-Sites-Authorization')).toBe(`Bearer ${env.CORE_ACCESS_TOKEN}`);
    expect(headers.get('x-mollyprobe-gateway-secret')).toBe(env.SURFACE_GATEWAY_SECRET);
    expect(headers.get('x-mollyprobe-surface')).toBe('admin');
    expect(headers.get('cookie')).toBe('molly_session=browser-session');
    expect(headers.get('origin')).toBe(env.APP_ADMIN_URL);
    for (const name of ['authorization', 'oai-authenticated-user-id', 'cf-connecting-ip', 'x-forwarded-host', 'x-forwarded-proto']) expect(headers.has(name)).toBe(false);
    expect(new TextDecoder().decode(options?.body as Uint8Array)).toBe('{"password":"owner-password"}');
  });
  it('adds the trusted configured origin for a same-site read without browser Origin', async () => {
    const core = mockCore();
    await forwardGateway(request('/api/application'), env);
    expect(new Headers(core.mock.calls[0][1]?.headers).get('Origin')).toBe(env.APP_ADMIN_URL);
  });
  it('forwards only the application session, dropping Cloudflare and Sites request cookies', async () => {
    const core = mockCore();
    const result = await forwardGateway(request('/api/session', { headers: {
      Cookie: '__cf_bm=platform-cookie; sites_session=private-hosting-cookie; molly_session=application-session; molly_session_extra=unrelated; other_session=other',
    } }), env);
    expect(result.status).toBe(200);
    expect(new Headers(core.mock.calls[0][1]?.headers).get('cookie')).toBe('molly_session=application-session');
  });
  it('omits Cookie when the browser has only platform cookies', async () => {
    const core = mockCore();
    expect((await forwardGateway(request('/api/application', { headers: { Cookie: '__cf_bm=platform-cookie; sites_session=private-hosting-cookie' } }), env)).status).toBe(200);
    expect(new Headers(core.mock.calls[0][1]?.headers).has('cookie')).toBe(false);
  });
  it('rejects ambiguous duplicate application session cookies', async () => {
    const core = mockCore();
    expect((await forwardGateway(request('/api/session', { headers: { Cookie: 'molly_session=first; molly_session=second' } }), env)).status).toBe(400);
    expect(core).not.toHaveBeenCalled();
  });
  it.each([
    ['https://evil.example', 'cross-origin'],
    ['https://rank.molly.example', 'other surface'],
    ['null', 'opaque origin'],
    ['', 'missing origin'],
  ])('refuses mutating requests with %s (%s)', async (origin) => {
    const core = mockCore();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (origin) headers.Origin = origin;
    const result = await forwardGateway(request('/api/admin/login', { method: 'POST', body: '{}', headers }), env);
    expect(result.status).toBe(403); expect(core).not.toHaveBeenCalled();
  });
  it('refuses a forged request host, including when Origin matches the forged host', async () => {
    const core = mockCore();
    const result = await forwardGateway(new Request('https://attacker.example/api/admin/login', { method: 'POST', body: '{}', headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' } }), env);
    expect(result.status).toBe(403); expect(core).not.toHaveBeenCalled();
  });
  it('refuses an explicitly cross-site read and does not add permissive CORS headers', async () => {
    const core = mockCore();
    const result = await forwardGateway(request('/api/config', { headers: { 'Sec-Fetch-Site': 'cross-site' } }), env);
    expect(result.status).toBe(403); expect(result.headers.has('Access-Control-Allow-Origin')).toBe(false); expect(core).not.toHaveBeenCalled();
  });
  it('forwards central admin review and settings mutations with the original JSON body', async () => {
    const core = mockCore();
    const path = '/api/admin/runs/12345678-1234-1234-1234-123456789012/review';
    const result = await forwardGateway(mutation(path, 'POST', '{"decision":"approve","note":"reviewed"}'), env);
    expect(result.status).toBe(200);
    expect(String(core.mock.calls[0][0])).toBe(env.CORE_API_URL + path);
    expect(core.mock.calls[0][1]?.method).toBe('POST');
    core.mockResolvedValueOnce(Response.json({ siteName: 'MollyProbe' }));
    expect((await forwardGateway(mutation('/api/admin/config', 'PUT', '{"siteName":"MollyProbe","announcement":""}'), env)).status).toBe(200);
  });
  it.each(['/api/runs', '/api/runs/12345678-1234-1234-1234-123456789012', '/api/models', '/api/leaderboard', '/api/admin/other'])('blocks admin routes outside the explicit allowlist: %s', async (path) => {
    const core = mockCore();
    expect((await forwardGateway(request(path), env)).status).toBe(403); expect(core).not.toHaveBeenCalled();
  });
  it.each(['/api/application', '/api/config', '/api/packages', '/api/leaderboard'])('permits rank read %s', async (path) => {
    const core = mockCore();
    expect((await forwardGateway(request(path, {}, 'rank'), { ...env, APP_SURFACE: 'rank' })).status).toBe(200);
    expect(new Headers(core.mock.calls[0][1]?.headers).get('x-mollyprobe-surface')).toBe('rank');
  });
  it.each([
    ['GET', '/api/session'], ['GET', '/api/admin/overview'], ['GET', '/api/runs'],
    ['POST', '/api/admin/login'], ['POST', '/api/runs'],
    ['POST', '/api/runs/12345678-1234-1234-1234-123456789012/step'],
    ['POST', '/api/leaderboard'], ['PUT', '/api/admin/config'],
  ])('blocks rank %s %s', async (method, path) => {
    const core = mockCore();
    const result = await forwardGateway(request(path, { method, headers: { Origin: env.APP_RANK_URL!, 'Content-Type': 'application/json' }, ...(method !== 'GET' ? { body: '{}' } : {}) }, 'rank'), { ...env, APP_SURFACE: 'rank' });
    expect(result.status).toBe(403); expect(core).not.toHaveBeenCalled();
  });
});

describe('gateway credentials, body bounds and response safety', () => {
  it.each([
    'http://probe.molly.example', 'https://user:password@probe.molly.example',
    'https://probe.molly.example/subpath', 'https://probe.molly.example/?key=secret',
    'https://probe.molly.example/#fragment', 'https://127.0.0.1', 'http://127.0.0.1:8787',
  ])('rejects invalid or unsafe core configuration %s', async (CORE_API_URL) => {
    const core = mockCore();
    expect((await forwardGateway(request('/api/config'), { ...env, CORE_API_URL })).status).toBe(503); expect(core).not.toHaveBeenCalled();
  });
  it('allows loopback only under the explicit test environment', async () => {
    const core = mockCore();
    const response = await forwardGateway(new Request('http://127.0.0.1:5174/api/config'), { ...env, APP_ENV: 'test', APP_ADMIN_URL: 'http://127.0.0.1:5174', CORE_API_URL: 'http://127.0.0.1:8787' });
    expect(response.status).toBe(200); expect(String(core.mock.calls[0][0])).toBe('http://127.0.0.1:8787/api/config');
  });
  it('requires server credentials instead of accepting client replacements', async () => {
    const core = mockCore();
    expect((await forwardGateway(request('/api/config', { headers: { 'OAI-Sites-Authorization': `Bearer ${env.CORE_ACCESS_TOKEN}` } }), { ...env, CORE_ACCESS_TOKEN: undefined })).status).toBe(503);
    expect(core).not.toHaveBeenCalled();
  });
  it('rejects a core origin pointing back to this gateway', async () => {
    const core = mockCore();
    expect((await forwardGateway(request('/api/config'), { ...env, CORE_API_URL: env.APP_ADMIN_URL })).status).toBe(503);
    expect(core).not.toHaveBeenCalled();
  });
  it('checks actual body size even without Content-Length', async () => {
    const core = mockCore();
    const response = await forwardGateway(mutation('/api/admin/login', 'POST', 'x'.repeat(65537)), env);
    expect(response.status).toBe(413); expect(core).not.toHaveBeenCalled();
  });
  it('bounds cookie headers before forwarding', async () => {
    const core = mockCore();
    expect((await forwardGateway(request('/api/session', { headers: { Cookie: `cookie=${'x'.repeat(8193)}` } }), env)).status).toBe(431);
    expect(core).not.toHaveBeenCalled();
  });
  it('rejects a redirect without following it or exposing its location', async () => {
    const core = mockCore(new Response(null, { status: 302, headers: { Location: 'https://attacker.example/collect' } }));
    const result = await forwardGateway(request('/api/session'), env);
    expect(result.status).toBe(502); expect(result.headers.has('Location')).toBe(false); expect(core).toHaveBeenCalledTimes(1);
  });
  it('forwards host-only session cookies while dropping upstream identity, authorization and CORS headers', async () => {
    mockCore(Response.json({ isAdmin: true }, { headers: {
      'Set-Cookie': 'molly_session=secure-session; Path=/; HttpOnly; Secure; SameSite=Strict',
      'OAI-Sites-Authorization': `Bearer ${env.CORE_ACCESS_TOKEN}`, 'x-mollyprobe-gateway-secret': env.SURFACE_GATEWAY_SECRET!,
      'Access-Control-Allow-Origin': '*', 'X-Internal-Identity': 'owner', 'Cache-Control': 'public,max-age=600',
    } }));
    const result = await forwardGateway(request('/api/session'), env);
    expect(result.status).toBe(200);
    expect(result.headers.get('Set-Cookie')).toContain('molly_session=secure-session');
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    for (const name of ['OAI-Sites-Authorization', 'x-mollyprobe-gateway-secret', 'Access-Control-Allow-Origin', 'X-Internal-Identity']) expect(result.headers.has(name)).toBe(false);
  });
  it('keeps the application session among multiple real Set-Cookie headers with platform Domain and Expires attributes', async () => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    headers.append('Set-Cookie', '__cf_bm=platform; Domain=chatgpt.site; Path=/; Expires=Sat, 28 Nov 2026 08:00:00 GMT; HttpOnly; Secure; SameSite=None');
    const session = 'molly_session=application; Path=/; Max-Age=1209600; HttpOnly; Secure; SameSite=Strict';
    headers.append('Set-Cookie', session);
    headers.append('Set-Cookie', 'sites_session=hosting; Domain=.chatgpt.site; Path=/; HttpOnly; Secure');
    mockCore(new Response('{"surface":"admin"}', { headers }));
    const result = await forwardGateway(request('/api/application'), env);
    expect(result.status).toBe(200);
    expect(result.headers.getSetCookie()).toEqual([session]);
    expect(await result.json()).toEqual({ surface: 'admin' });
  });
  it.each(['admin', 'rank'] as const)('does not fail %s bootstrap when only a Cloudflare platform cookie is present', async (surface) => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    headers.append('Set-Cookie', '__cf_bm=platform; Domain=chatgpt.site; Path=/; HttpOnly; Secure; SameSite=None');
    headers.append('Set-Cookie', 'sites_auth=hosting; Domain=.chatgpt.site; Path=/; Secure');
    mockCore(new Response(JSON.stringify({ surface }), { headers }));
    const result = await forwardGateway(request('/api/application', {}, surface), { ...env, APP_SURFACE: surface });
    expect(result.status).toBe(200);
    expect(result.headers.getSetCookie()).toEqual([]);
  });
  it('rejects a cookie scoped to the core domain instead of the current gateway host', async () => {
    mockCore(Response.json({}, { headers: { 'Set-Cookie': 'molly_session=abc; Domain=probe.molly.example; Path=/' } }));
    expect((await forwardGateway(request('/api/session'), env)).status).toBe(502);
  });
  it.each([
    `molly_session=${env.CORE_ACCESS_TOKEN}; Path=/; HttpOnly`,
    `molly_session=${env.SURFACE_GATEWAY_SECRET}; Path=/; HttpOnly`,
    `molly_session=${'x'.repeat(8193)}; Path=/; HttpOnly`,
  ])('retains application session credential and size checks', async (cookie) => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    headers.append('Set-Cookie', '__cf_bm=platform; Domain=chatgpt.site; Path=/');
    headers.append('Set-Cookie', cookie);
    mockCore(new Response('{}', { headers }));
    const result = await forwardGateway(request('/api/session'), env);
    expect(result.status).toBe(502);
    expect(result.headers.getSetCookie()).toEqual([]);
  });
  it.each(['CORE_ACCESS_TOKEN', 'SURFACE_GATEWAY_SECRET'] as const)('does not leak an accidentally echoed %s', async (key) => {
    mockCore(Response.json({ error: env[key] }));
    const response = await forwardGateway(request('/api/session'), env);
    expect(response.status).toBe(502); expect(await response.text()).not.toContain(env[key]);
  });
  it('does not expose raw networking errors that may include server secrets', async () => {
    const core = mockCore(); core.mockRejectedValue(new Error(`${env.CORE_ACCESS_TOKEN}: upstream failure`));
    const response = await forwardGateway(request('/api/config'), env);
    expect(response.status).toBe(502); expect(await response.text()).not.toContain(env.CORE_ACCESS_TOKEN);
  });
  it('does not leak credentials through Content-Type or JSON escape sequences', async () => {
    const core = mockCore(new Response('{}', { headers: { 'Content-Type': `application/json; server=${env.CORE_ACCESS_TOKEN}` } }));
    expect((await forwardGateway(request('/api/config'), env)).status).toBe(502);
    const escaped = [...env.CORE_ACCESS_TOKEN!].map(ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
    core.mockResolvedValueOnce(new Response(`{"debug":"${escaped}"}`, { headers: { 'Content-Type': 'application/json' } }));
    expect((await forwardGateway(request('/api/config'), env)).status).toBe(502);
  });
  it('aborts a stalled core request at the 30 second gateway deadline', async () => {
    vi.useFakeTimers();
    const core = mockCore();
    core.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    }));
    const pending = forwardGateway(request('/api/config'), env);
    await vi.advanceTimersByTimeAsync(30_000);
    const result = await pending;
    expect(result.status).toBe(504);
  });
});
