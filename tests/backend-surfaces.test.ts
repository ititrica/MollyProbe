import { describe, expect, it } from 'vitest';
import { applicationConfig, assertSurfaceOrigin, constantTimeSecretEqual, determineSurface, isApiRouteAllowed, resolveSurfaceContext, type SurfaceEnv } from '../server/surfaces';
const secret='gateway-test-secret-at-least-32-characters';
const env:SurfaceEnv={APP_ENV:'production',APP_SURFACE:'probe',APP_PROBE_URL:'https://probe.example',APP_ADMIN_URL:'https://admin.example',APP_RANK_URL:'https://rank.example',SURFACE_GATEWAY_SECRET:secret};
const gateway=(surface='admin',origin='https://admin.example',method='GET')=>new Request('https://core.example/api/application',{method,headers:{'x-mollyprobe-surface':surface,'x-mollyprobe-gateway-secret':secret,origin}});
describe('separate application surfaces',()=>{
  it('defaults to probe and never infers privileged production surface from hostname',()=>{
    expect(determineSurface(new Request('https://admin.example'),{})).toBe('probe');
    expect(determineSurface(new Request('https://core.example',{headers:{host:'admin.localhost:5173','x-forwarded-host':'admin.example'}}),env)).toBe('probe');
    expect(determineSurface(new Request('https://admin.example'),{APP_SURFACE:'admin'})).toBe('admin');
  });
  it('recognizes authenticated gateway surfaces only',()=>{
    expect(resolveSurfaceContext(gateway(),env)).toEqual({surface:'admin',trustedGateway:true});
    expect(resolveSurfaceContext(gateway('rank','https://rank.example'),env)).toEqual({surface:'rank',trustedGateway:true});
    expect(()=>determineSurface(gateway('probe','https://probe.example'),env)).toThrow();
    expect(()=>determineSurface(gateway(),{...env,SURFACE_GATEWAY_SECRET:'short'})).toThrow();
  });
  it.each([{'x-mollyprobe-surface':'admin'},{'x-mollyprobe-surface':'admin','x-mollyprobe-gateway-secret':'forged'},{'x-mollyprobe-gateway-secret':secret}])('rejects incomplete or forged gateway headers %j',headers=>{
    expect(()=>determineSurface(new Request('https://core.example',{headers:headers as Record<string,string>}),env)).toThrow('身份验证');
  });
  it('compares gateway secrets without accepting prefixes or suffixes',()=>{
    expect(constantTimeSecretEqual(secret,secret)).toBe(true);
    expect(constantTimeSecretEqual(secret+'x',secret)).toBe(false);
    expect(constantTimeSecretEqual(secret.slice(1),secret)).toBe(false);
    expect(constantTimeSecretEqual('',secret)).toBe(false);
  });
  it('requires the configured gateway Origin even for read-only calls',()=>{
    expect(()=>assertSurfaceOrigin(gateway(),env)).not.toThrow();
    expect(()=>assertSurfaceOrigin(gateway('admin','https://probe.example'),env)).toThrow();
    const noOrigin=gateway();noOrigin.headers.delete('origin');expect(()=>assertSurfaceOrigin(noOrigin,env)).toThrow();
    expect(()=>assertSurfaceOrigin(gateway(),{...env,APP_ADMIN_URL:undefined})).toThrow('尚未配置');
  });
  it('rejects cross-origin writes to native probe and admin frontends',()=>{
    expect(()=>assertSurfaceOrigin(new Request('https://probe.example/api/runs',{method:'POST',headers:{origin:'https://admin.example'}}),env)).toThrow();
    expect(()=>assertSurfaceOrigin(new Request('https://probe.example/api/runs',{method:'POST',headers:{origin:'https://probe.example'}}),env)).not.toThrow();
    expect(()=>assertSurfaceOrigin(new Request('https://probe.example/api/runs',{method:'POST'}),env)).toThrow();
  });
  it('supports three development hostnames and a constrained Vite Host',()=>{
    for(const surface of ['probe','admin','rank'] as const){
      const request=new Request(`http://${surface}.localhost:5173/api/application`);
      expect(determineSurface(request,{APP_ENV:'development'})).toBe(surface);
      expect(applicationConfig(request,{APP_ENV:'development'})).toEqual({surface,urls:{probe:'http://probe.localhost:5173',admin:'http://probe.localhost:5173/admin',rank:'http://probe.localhost:5173/rank'}});
    }
    const proxied=new Request('http://127.0.0.1:8787/api/admin/login',{method:'POST',headers:{host:'admin.localhost:5173',origin:'http://admin.localhost:5173'}});
    expect(determineSurface(proxied,{APP_ENV:'development'})).toBe('admin');expect(()=>assertSurfaceOrigin(proxied,{APP_ENV:'development'})).not.toThrow();
    expect(determineSurface(proxied,{APP_ENV:'production'})).toBe('probe');
  });
  it('preserves the Vite frontend port only for local development',()=>{
    const request=new Request('http://127.0.0.1:8787/api/application',{headers:{'x-mollyprobe-dev-host':'admin.localhost:5173'}});
    expect(applicationConfig(request,{APP_ENV:'development'})).toEqual({surface:'admin',urls:{probe:'http://probe.localhost:5173',admin:'http://probe.localhost:5173/admin',rank:'http://probe.localhost:5173/rank'}});
    expect(determineSurface(request,{APP_ENV:'production'})).toBe('probe');
    request.headers.set('x-mollyprobe-dev-host','admin.evil.example:5173');expect(()=>determineSurface(request,{APP_ENV:'development'})).toThrow();
  });
  it('does not use the development origin allowance to cross surfaces',()=>{
    const request=new Request('http://probe.localhost:8787/api/runs',{method:'POST',headers:{origin:'http://admin.localhost:5173'}});
    expect(()=>assertSurfaceOrigin(request,{APP_ENV:'development'})).toThrow();
    request.headers.set('origin','http://probe.localhost:5173');expect(()=>assertSurfaceOrigin(request,{APP_ENV:'development'})).not.toThrow();
    request.headers.set('origin','http://probe.localhost.evil.example:5173');expect(()=>assertSurfaceOrigin(request,{APP_ENV:'development'})).toThrow();
  });
  it('supports an explicitly configured local Docker port without trusting remote hosts',()=>{
    const localEnv={APP_ENV:'development',LOCAL_HTTP_PORT:'18787'};
    const request=new Request('http://localhost:18787/api/admin/login',{method:'POST',headers:{origin:'http://localhost:18787'}});
    expect(determineSurface(request,localEnv)).toBe('admin');
    expect(()=>assertSurfaceOrigin(request,localEnv)).not.toThrow();
    expect(determineSurface(new Request('http://localhost:18787/api/leaderboard'),localEnv)).toBe('rank');
    expect(determineSurface(request,{APP_ENV:'development'})).toBe('probe');
    expect(determineSurface(request,{APP_ENV:'production',LOCAL_HTTP_PORT:'18787'})).toBe('probe');
    request.headers.set('origin','http://attacker.example:18787');
    expect(()=>assertSurfaceOrigin(request,localEnv)).toThrow();
    request.headers.set('x-mollyprobe-dev-host','admin.localhost:18787@attacker.example:18787');
    expect(()=>determineSurface(request,localEnv)).toThrow();
  });
  it('returns configured origins without inventing unowned domains',()=>{
    expect(applicationConfig(gateway(),env)).toEqual({surface:'admin',urls:{probe:'https://probe.example',admin:'https://admin.example',rank:'https://rank.example'}});
    expect(applicationConfig(new Request('https://probe.example'),{})).toEqual({surface:'probe',urls:{probe:'https://probe.example',admin:'',rank:''}});
    expect(()=>applicationConfig(new Request('https://probe.example'),{APP_ADMIN_URL:'https://admin.example/login'})).toThrow();
  });
});
describe('surface API allowlists',()=>{
  it.each(['probe','admin','rank'] as const)('shares only public application metadata for %s',surface=>{
    for(const path of ['/api/application','/api/config','/api/packages'])expect(isApiRouteAllowed(surface,'GET',path)).toBe(true);
    expect(isApiRouteAllowed(surface,'POST','/api/application')).toBe(false);
  });
  it('keeps the ranking surface read only without sessions or keys',()=>{
    expect(isApiRouteAllowed('rank','GET','/api/leaderboard')).toBe(true);
    for(const path of ['/api/session','/api/runs','/api/models','/api/admin/login','/api/admin/overview'])for(const method of ['GET','POST','PUT','DELETE'])expect(isApiRouteAllowed('rank',method,path)).toBe(false);
  });
  it('allows review administration without any sampling endpoints',()=>{
    expect(isApiRouteAllowed('admin','POST','/api/admin/login')).toBe(true);
    expect(isApiRouteAllowed('admin','POST','/api/admin/runs/01234567-0123-4567-89ab-0123456789ab/review')).toBe(true);
    expect(isApiRouteAllowed('admin','PUT','/api/admin/config')).toBe(true);
    expect(isApiRouteAllowed('admin','POST','/api/models')).toBe(false);
    for(const method of ['GET','POST'])for(const path of ['/api/runs','/api/runs/01234567-0123-4567-89ab-0123456789ab','/api/runs/01234567-0123-4567-89ab-0123456789ab/step'])expect(isApiRouteAllowed('admin',method,path)).toBe(false);
  });
  it('does not expose administrator routes through the probe surface',()=>{
    expect(isApiRouteAllowed('probe','POST','/api/models')).toBe(true);
    expect(isApiRouteAllowed('probe','POST','/api/runs')).toBe(true);
    expect(isApiRouteAllowed('probe','GET','/api/runs')).toBe(true);
    expect(isApiRouteAllowed('probe','POST','/api/admin/login')).toBe(false);
    expect(isApiRouteAllowed('probe','GET','/api/admin/overview')).toBe(false);
    expect(isApiRouteAllowed('probe','GET','/api/leaderboard')).toBe(false);
  });
});

describe('unified production hostname',()=>{
  const unified:SurfaceEnv={APP_ENV:'production',APP_LAYOUT:'unified',APP_PROBE_URL:'https://probe.mollycloud.org'};
  it('routes by API path while retaining separate authorization boundaries',()=>{
    for(const [path,surface] of [['/api/admin/session','admin'],['/api/admin/login','admin'],['/api/admin/overview','admin'],['/api/leaderboard','rank'],['/api/jobs','probe'],['/api/history','probe']]) {
      expect(resolveSurfaceContext(new Request('https://probe.mollycloud.org'+path),unified)).toEqual({surface,trustedGateway:false});
    }
    expect(applicationConfig(new Request('https://probe.mollycloud.org/api/application'),unified).urls).toEqual({probe:'https://probe.mollycloud.org',admin:'https://probe.mollycloud.org/admin',rank:'https://probe.mollycloud.org/rank'});
  });
  it('does not trust forged gateway headers or cross-origin admin writes',()=>{
    expect(()=>resolveSurfaceContext(new Request('https://probe.mollycloud.org/api/admin/overview',{headers:{'x-mollyprobe-surface':'admin'}}),unified)).toThrow();
    expect(()=>assertSurfaceOrigin(new Request('https://probe.mollycloud.org/api/admin/login',{method:'POST',headers:{origin:'https://evil.example'}}),unified)).toThrow();
    expect(()=>assertSurfaceOrigin(new Request('https://probe.mollycloud.org/api/admin/login',{method:'POST',headers:{origin:'https://probe.mollycloud.org'}}),unified)).not.toThrow();
  });
});
