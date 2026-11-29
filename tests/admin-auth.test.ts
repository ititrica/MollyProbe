import { afterAll,beforeAll,beforeEach,describe,it,expect } from 'vitest';
import { build } from 'esbuild';
import { readFile,readdir } from 'node:fs/promises';
import { Miniflare,convertV4MiniflareOptions } from 'miniflare';
import { createAdminCredential,readAdminCredential,verifyAdminPassword,changeAdminPasswordStatements } from '../server/admin-auth';
import { digest } from '../server/probes';

const origin='https://probe.molly.example',bootstrap='fixture-original-admin-password',next='fixture-replacement-password-2026';
let mf:Miniflare,db:D1Database;
const cookies=new Map<string,string>();
beforeAll(async()=>{
  const bundle=await build({entryPoints:['server/index.ts'],bundle:true,write:false,format:'esm',loader:{'.bin':'binary'},platform:'browser',target:'es2022'});
  mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-11-28',d1Databases:['DB'],
    bindings:{APP_ENV:'production',APP_LAYOUT:'unified',APP_SURFACE:'probe',APP_PROBE_URL:origin,ADMIN_PASSWORD:bootstrap}}));
  db=await mf.getD1Database('DB') as unknown as D1Database;
  for(const name of (await readdir('drizzle')).filter(n=>n.endsWith('.sql')).sort()){
    const sql=await readFile('drizzle/'+name,'utf8');
    await db.batch(sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
  }
});
beforeEach(async()=>{cookies.clear();await db.batch(['admin_credentials','sessions','rate_limits','audit_log'].map(t=>db.prepare('DELETE FROM '+t)));});
afterAll(async()=>{await mf?.dispose();});
async function request(user:string,path:string,body?:unknown,requestOrigin=origin){
  const res=await mf.dispatchFetch(origin+path,{method:body===undefined?'GET':'POST',headers:{origin:requestOrigin,'content-type':'application/json',cookie:cookies.get(user)??''},body:body===undefined?undefined:JSON.stringify(body)});
  const cookie=res.headers.get('set-cookie');if(cookie)cookies.set(user,cookie.split(';')[0]);
  return {status:res.status,data:await res.json() as any,cookie};
}
const login=(user:string,password=bootstrap)=>request(user,'/api/admin/login',{password});
const change=(user:string,currentPassword=bootstrap,newPassword=next,confirmPassword=newPassword)=>request(user,'/api/admin/password',{currentPassword,newPassword,confirmPassword});

describe('administrator password changes',()=>{
  it('requires admin authentication and same-origin requests',async()=>{
    expect((await change('guest')).status).toBe(401);
    await login('admin');
    expect((await request('admin','/api/admin/password',{currentPassword:bootstrap,newPassword:next,confirmPassword:next},'https://other.example')).status).toBe(403);
    expect(await readAdminCredential(db)).toBeNull();
  });
  it('validates current password, confirmation, length and changed value without revoking valid sessions',async()=>{
    await login('admin');
    expect((await change('admin','wrong')).status).toBe(400);
    expect((await change('admin',bootstrap,next,'different')).status).toBe(400);
    expect((await change('admin',bootstrap,'short')).status).toBe(400);
    expect((await change('admin',bootstrap,bootstrap)).status).toBe(400);
    expect(await readAdminCredential(db)).toBeNull();
    expect((await request('admin','/api/admin/session')).data.isAdmin).toBe(true);
  });
  it('persists only a salted hash, revokes all admins, preserves guests and rejects the bootstrap after changing',async()=>{
    await login('admin');await login('other-admin');
    const oldCookie=cookies.get('admin')!;
    await request('guest','/api/session');const guestCookie=cookies.get('guest');
    const result=await change('admin');
    expect(result).toMatchObject({status:200,data:{isAdmin:false,adminConfigured:true}});
    expect(result.cookie).toContain('Max-Age=0');
    cookies.set('admin',oldCookie);
    expect((await request('admin','/api/admin/overview')).status).toBe(401);
    expect((await request('other-admin','/api/admin/overview')).status).toBe(401);
    expect((await request('guest','/api/session')).status).toBe(200);expect(cookies.get('guest')).toBe(guestCookie);
    expect((await login('admin',bootstrap)).status).toBe(401);
    expect((await login('admin',next)).data.isAdmin).toBe(true);
    const stored=(await readAdminCredential(db))!;
    expect(stored).toMatchObject({iterations:100000});
    expect(stored.password_hash).toMatch(/^[a-f0-9]{64}$/);expect(stored.salt).toMatch(/^[a-f0-9]{32}$/);
    expect(await verifyAdminPassword(next,stored,undefined)).toBe(true);
    expect(await verifyAdminPassword(bootstrap,stored,bootstrap)).toBe(false);
    const audit=(await db.prepare('SELECT * FROM audit_log').all()).results;
    expect(audit.filter(r=>r.action==='admin.password.change')).toHaveLength(1);
    const persisted=JSON.stringify({stored,audit});expect(persisted).not.toContain(next);expect(persisted).not.toContain(bootstrap);
    expect((await request('guest','/api/config')).data).not.toHaveProperty('password_hash');
  });
  it('supports repeated changes and fails closed for stale credential versions',async()=>{
    await login('admin');await change('admin');await login('admin',next);
    const staleVersion=(await readAdminCredential(db))!.version;
    const newer=next+'-again';expect((await change('admin',next,newer)).status).toBe(200);
    expect((await login('admin',next)).status).toBe(401);expect((await login('admin',newer)).status).toBe(200);
    const raw=cookies.get('admin')!.split('=')[1];
    await db.prepare('UPDATE sessions SET admin_version=? WHERE id=?').bind(staleVersion,await digest(raw)).run();
    expect((await request('admin','/api/admin/overview')).status).toBe(401);
  });
  it('allows only one concurrent credential update and never lets an old snapshot reauthenticate',async()=>{
    await login('admin');await login('other-admin');
    const sessionId=await digest(cookies.get('admin')!.split('=')[1]);
    const a=await createAdminCredential(next),b=await createAdminCredential(next+'-other');
    expect(a.salt).not.toBe(b.salt);
    const batches=await Promise.all([a,b].map(c=>db.batch(changeAdminPasswordStatements(db,c,'bootstrap',sessionId,'fixture-admin'))));
    expect(batches.map(r=>r[0].meta.changes).sort()).toEqual([0,1]);
    expect((await db.prepare("SELECT COUNT(*) n FROM sessions WHERE role='admin'").first<{n:number}>())?.n).toBe(0);
    expect((await db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='admin.password.change'").first<{n:number}>())?.n).toBe(1);
    await request('guest','/api/admin/session');
    const guest=await digest(cookies.get('guest')!.split('=')[1]);
    const stale=await db.prepare(`UPDATE sessions SET role='admin',admin_version='bootstrap' WHERE id=?
      AND COALESCE((SELECT version FROM admin_credentials WHERE id=1),'bootstrap')='bootstrap'`).bind(guest).run();
    expect(stale.meta.changes).toBe(0);
  });
  it('rate limits attempts to change passwords',async()=>{
    await login('admin');
    for(let i=0;i<5;i++)expect((await change('admin','wrong')).status).toBe(400);
    expect((await change('admin')).status).toBe(429);
  });
});
