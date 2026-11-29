import type { ApplicationConfig, ApplicationSurface } from '../shared/types';
import { AppError } from './security';

export interface SurfaceEnv {
  APP_ENV?: string;
  LOCAL_HTTP_PORT?: string;
  APP_SURFACE?: ApplicationSurface;
  APP_LAYOUT?: 'unified' | 'separate';
  APP_PROBE_URL?: string;
  APP_ADMIN_URL?: string;
  APP_RANK_URL?: string;
  SURFACE_GATEWAY_SECRET?: string;
}
export interface SurfaceContext { surface: ApplicationSurface; trustedGateway: boolean; }
export const GATEWAY_SECRET_HEADER = 'x-mollyprobe-gateway-secret';
export const GATEWAY_SURFACE_HEADER = 'x-mollyprobe-surface';
const surfaces = new Set<ApplicationSurface>(['probe', 'admin', 'rank']);
const mutations = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const isSurface = (value: unknown): value is ApplicationSurface => typeof value === 'string' && surfaces.has(value as ApplicationSurface);
const localSurface = (host: string): ApplicationSurface | undefined => {
  if (['localhost', '127.0.0.1', '[::1]', 'probe.localhost'].includes(host)) return 'probe';
  if (host === 'admin.localhost') return 'admin';
  if (host === 'rank.localhost') return 'rank';
};
const allowedLocalPort = (port: string, env: SurfaceEnv) => port === '5173' || port === '8787'
  || (port === env.LOCAL_HTTP_PORT && /^\d{4,5}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535);
function allowedLocalHost(host: string, env: SurfaceEnv): boolean {
  try {
    const url = new URL('http://' + host);
    return !!localSurface(url.hostname) && allowedLocalPort(url.port, env) && url.host === host && url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

/** Fixed-length comparison avoids early exits based on secret contents. */
export function constantTimeSecretEqual(provided: string, expected: string): boolean {
  if (expected.length < 32 || expected.length > 256) return false;
  let difference = provided.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) difference |= (provided.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  return difference === 0;
}
function localRequestUrl(request: Request, env: SurfaceEnv): URL | null {
  if (env.APP_ENV !== 'development') return null;
  const url = new URL(request.url);
  if (!localSurface(url.hostname) || !allowedLocalPort(url.port, env)) return null;
  // Vite may preserve Host while its proxy targets loopback. Only honor a strictly
  // allowlisted Host on an already-local development request, never forwarded headers.
  const devHost = request.headers.get('x-mollyprobe-dev-host');
  if (devHost) {
    if (!allowedLocalHost(devHost, env)) throw new AppError('本地入口地址无效。', 403);
    return new URL(`${url.protocol}//${devHost}`);
  }
  const host = request.headers.get('host');
  if (host && allowedLocalHost(host, env)) return new URL(`${url.protocol}//${host}`);
  return url;
}
export function resolveSurfaceContext(request: Request, env: SurfaceEnv): SurfaceContext {
  const claimed = request.headers.get(GATEWAY_SURFACE_HEADER);
  const secret = request.headers.get(GATEWAY_SECRET_HEADER);
  if (claimed !== null || secret !== null) {
    if ((claimed !== 'admin' && claimed !== 'rank') || !secret || !constantTimeSecretEqual(secret, env.SURFACE_GATEWAY_SECRET || '')) throw new AppError('入口身份验证失败。', 403);
    return { surface: claimed, trustedGateway: true };
  }
  const local = localRequestUrl(request, env);
  if (local) {
    const hostSurface = localSurface(local.hostname)!;
    const path = new URL(request.url).pathname;
    if (hostSurface === 'probe') {
      if (path.startsWith('/api/admin/')) return { surface: 'admin', trustedGateway: false };
      if (path === '/api/leaderboard') return { surface: 'rank', trustedGateway: false };
    }
    return { surface: hostSurface, trustedGateway: false };
  }
  if (env.APP_SURFACE !== undefined && !isSurface(env.APP_SURFACE)) throw new AppError('站点入口配置无效。', 503);
  if (env.APP_LAYOUT === 'unified' && (!env.APP_SURFACE || env.APP_SURFACE === 'probe')) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/admin/')) return { surface: 'admin', trustedGateway: false };
    if (path === '/api/leaderboard') return { surface: 'rank', trustedGateway: false };
  }
  return { surface: env.APP_SURFACE || 'probe', trustedGateway: false };
}
export function determineSurface(request: Request, env: SurfaceEnv): ApplicationSurface { return resolveSurfaceContext(request, env).surface; }

function configuredOrigin(value: string | undefined, env: SurfaceEnv): string | null {
  if (!value) return null;
  let url: URL; try { url = new URL(value); } catch { throw new AppError('站点入口地址配置无效。', 503); }
  const local = env.APP_ENV === 'development' && !!localSurface(url.hostname) && allowedLocalPort(url.port, env) && url.protocol === 'http:';
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) throw new AppError('站点入口地址必须为 HTTPS 根地址。', 503);
  return url.origin;
}
function configuredUrls(env: SurfaceEnv): Record<ApplicationSurface, string | null> {
  return { probe: configuredOrigin(env.APP_PROBE_URL, env), admin: configuredOrigin(env.APP_ADMIN_URL, env), rank: configuredOrigin(env.APP_RANK_URL, env) };
}
export function applicationConfig(request: Request, env: SurfaceEnv, surface = determineSurface(request, env)): ApplicationConfig {
  const configured = configuredUrls(env); const local = localRequestUrl(request, env); const origin = new URL(request.url).origin;
  if (local) {
    const origin = 'http://probe.localhost:' + local.port;
    return { surface, urls: { probe: origin, admin: origin + '/admin', rank: origin + '/rank' } };
  }
  if (env.APP_LAYOUT === 'unified') {
    const base = configured.probe || origin;
    return { surface, urls: { probe: base, admin: base + '/admin', rank: base + '/rank' } };
  }
  return { surface, urls: { probe: configured.probe || (surface === 'probe' ? origin : ''), admin: configured.admin || (surface === 'admin' ? origin : ''), rank: configured.rank || (surface === 'rank' ? origin : '') } };
}

/** Each frontend has a separate API allowlist, enforced again by the shared core. */
export function isApiRouteAllowed(surface: ApplicationSurface, method: string, path: string): boolean {
  if (method === 'GET' && ['/api/application', '/api/config', '/api/packages', '/api/status'].includes(path)) return true;
  if (surface === 'rank') return method === 'GET' && path === '/api/leaderboard';
  if (surface === 'admin') {
    if (method === 'GET') return ['/api/session', '/api/admin/session', '/api/admin/overview', '/api/admin/probes'].includes(path);
    if (method === 'POST') return ['/api/admin/login', '/api/admin/logout','/api/admin/password'].includes(path) || /^\/api\/admin\/runs\/[0-9a-f-]{36}\/review$/.test(path);
    return method === 'PUT' && path === '/api/admin/config';
  }
  if (method === 'GET') return ['/api/session', '/api/probes', '/api/runs', '/api/history', '/api/job-modes'].includes(path) || /^\/api\/runs\/[0-9a-f-]{36}$/.test(path);
  return method === 'POST' && (['/api/models', '/api/runs', '/api/jobs'].includes(path) || /^\/api\/runs\/[0-9a-f-]{36}\/(?:step|cancel|submit)$/.test(path));
}
export function assertSurfaceOrigin(request: Request, env: SurfaceEnv, context = resolveSurfaceContext(request, env)): void {
  const origin = request.headers.get('origin');
  if (context.trustedGateway) {
    const expected = configuredUrls(env)[context.surface];
    if (!expected) throw new AppError('共享服务尚未配置该入口地址。', 503);
    if (!origin || origin !== expected) throw new AppError('网关请求来源校验失败。', 403);
    return;
  }
  if (!mutations.has(request.method)) return;
  const local = localRequestUrl(request, env);
  const expected = local?.origin || new URL(request.url).origin;
  if (origin === expected) return;
  if (local && origin) {
    try {
      const supplied = new URL(origin);
      if (supplied.origin === origin && supplied.protocol === 'http:' && allowedLocalPort(supplied.port, env) && supplied.hostname === local.hostname) return;
    } catch { /* Invalid browser origins fail closed. */ }
  }
  throw new AppError('请求来源校验失败，请从对应站点入口操作。', 403);
}
