import { digest } from './probes';

export interface AdminCredential {
  salt: string;
  password_hash: string;
  iterations: number;
  version: string;
  updated_at: string;
}
// Workerd's WebCrypto PBKDF2 ceiling is 100,000 iterations. Keep the work factor
// with the record so it can be upgraded without invalidating stored passwords.
const iterations = 100_000;
const hex = (bytes: Uint8Array) => Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const bytes = (value: string) => new Uint8Array(value.match(/../g)!.map(b=>parseInt(b,16)));
function equal(a: string,b: string) {
  let diff=a.length^b.length;
  for(let i=0;i<b.length;i++)diff|=(a.charCodeAt(i)||0)^b.charCodeAt(i);
  return diff===0;
}
async function derive(password: string,salt: string,rounds: number) {
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:bytes(salt),iterations:rounds},key,256)));
}
export function readAdminCredential(db:D1Database) {
  return db.prepare('SELECT salt,password_hash,iterations,version,updated_at FROM admin_credentials WHERE id=1').first<AdminCredential>();
}
export async function verifyAdminPassword(password:string,stored:AdminCredential|null,bootstrap?:string) {
  if(stored) {
    if(!/^[a-f0-9]{32}$/.test(stored.salt)||!/^[a-f0-9]{64}$/.test(stored.password_hash)||!Number.isInteger(stored.iterations)||stored.iterations<1||stored.iterations>iterations)return false;
    return equal(await derive(password,stored.salt,stored.iterations),stored.password_hash);
  }
  return !!bootstrap&&bootstrap.length>=16&&equal(await digest(password),await digest(bootstrap));
}
export async function createAdminCredential(password:string):Promise<AdminCredential> {
  const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
  return {salt,password_hash:await derive(password,salt,iterations),iterations,version:crypto.randomUUID(),updated_at:new Date().toISOString()};
}

/** Compare-and-swap prevents concurrent changes and in-flight old-password
 * logins from overwriting or authenticating against a newer credential. */
export function changeAdminPasswordStatements(db:D1Database,credential:AdminCredential,previousVersion:string,sessionId:string,actor:string) {
  return [
    db.prepare(`INSERT INTO admin_credentials(id,salt,password_hash,iterations,version,updated_at)
      SELECT 1,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions WHERE id=? AND role='admin' AND expires_at>?)
        AND COALESCE((SELECT version FROM admin_credentials WHERE id=1),'bootstrap')=?
      ON CONFLICT(id) DO UPDATE SET salt=excluded.salt,password_hash=excluded.password_hash,
        iterations=excluded.iterations,version=excluded.version,updated_at=excluded.updated_at
      WHERE admin_credentials.version=?`).bind(credential.salt,credential.password_hash,credential.iterations,credential.version,credential.updated_at,sessionId,Date.now(),previousVersion,previousVersion),
    db.prepare("DELETE FROM sessions WHERE role='admin' AND EXISTS(SELECT 1 FROM admin_credentials WHERE id=1 AND version=?)").bind(credential.version),
    db.prepare(`INSERT INTO audit_log(id,actor,action,subject,created_at)
      SELECT ?,?,'admin.password.change','admin',? WHERE EXISTS(SELECT 1 FROM admin_credentials WHERE id=1 AND version=?)`)
      .bind(crypto.randomUUID(),actor,credential.updated_at,credential.version),
  ];
}
