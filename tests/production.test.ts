import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { productionHttpsRedirect } from '../server/web';

const origin='https://probe.mollycloud.org';
const password='isolated-production-test-password';
let mf:Miniflare;
beforeAll(async()=>{
  const bundle=await build({entryPoints:['server/index.ts'],bundle:true,write:false,format:'esm',loader:{'.bin':'binary'},platform:'browser',target:'es2022'});
  mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-11-28',d1Databases:['DB'],bindings:{APP_ENV:'production',APP_LAYOUT:'unified',APP_SURFACE:'probe',APP_PROBE_URL:origin,ADMIN_PASSWORD:password,TRUST_SITES_IDENTITY:'false'}}));
  const db=await mf.getD1Database('DB');
  for(const file of (await readdir('drizzle')).filter(name=>name.endsWith('.sql')).sort()) {
    const sql=await readFile('drizzle/'+file,'utf8');
    await db.batch(sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
  }
});
afterAll(async()=>{await mf?.dispose();});

describe('production unified deployment',()=>{
  it('upgrades production HTTP on this Worker without changing local preview',()=>{
    const request=new Request('http://probe.mollycloud.org/probe?model=test');
    const response=productionHttpsRedirect(request,{APP_ENV:'production'});
    expect(response?.status).toBe(308);
    expect(response?.headers.get('location')).toBe('https://probe.mollycloud.org/probe?model=test');
    expect(productionHttpsRedirect(request,{APP_ENV:'development'})).toBeNull();
    expect(productionHttpsRedirect(new Request(origin),{APP_ENV:'production'})).toBeNull();
  });
  it('serves history and leaderboard anonymously on the production hostname',async()=>{
    const history=await mf.dispatchFetch(origin+'/api/history');
    expect(history.status).toBe(200);expect(await history.json()).toEqual({records:[]});
    const rank=await mf.dispatchFetch(origin+'/api/leaderboard');
    expect(rank.status).toBe(200);expect(await rank.json()).toMatchObject({entries:[]});
  });
  it('requires authentication for admin and isolates the admin cookie from guest requests',async()=>{
    expect((await mf.dispatchFetch(origin+'/api/admin/overview')).status).toBe(401);
    const login=await mf.dispatchFetch(origin+'/api/admin/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({password})});
    expect(login.status).toBe(200);
    const cookie=login.headers.get('set-cookie')!;
    expect(cookie).toContain('molly_admin_session=');expect(cookie).toContain('Secure');expect(cookie).toContain('HttpOnly');
    const headers={cookie:cookie.split(';')[0]};
    const overview=await mf.dispatchFetch(origin+'/api/admin/overview',{headers});
    expect(overview.status).toBe(200);
    const guest=await mf.dispatchFetch(origin+'/api/session',{headers});
    expect(await guest.json()).toMatchObject({isAdmin:false});
  });
  it('rejects cross-site admin writes before any login or configuration change',async()=>{
    const response=await mf.dispatchFetch(origin+'/api/admin/login',{method:'POST',headers:{origin:'https://mollycloud.org','content-type':'application/json'},body:JSON.stringify({password})});
    expect(response.status).toBe(403);
  });
});
