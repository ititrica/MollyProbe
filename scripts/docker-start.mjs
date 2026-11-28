import { readFile, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const secretFile = process.env.MOLLYPROBE_SECRET_FILE || '/run/secrets/local_config';
const { ADMIN_PASSWORD } = parseEnv(await readFile(secretFile, 'utf8'));
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 16) throw new Error('Local administrator password is missing or too short.');
const data = process.env.MOLLYPROBE_DATA_DIR || '/data';
const localPort = process.env.LOCAL_HTTP_PORT || '18787';
if (!/^\d{4,5}$/.test(localPort) || Number(localPort) < 1024 || Number(localPort) > 65535) throw new Error('Invalid local HTTP port.');
await mkdir(data, { recursive: true });

const mf = new Miniflare(convertV4MiniflareOptions({
  name: 'mollyprobe', modules: true, script: await readFile('dist/server/index.js', 'utf8'),
  compatibilityDate: '2026-11-28', compatibilityFlags: ['nodejs_compat'],
  host: '0.0.0.0', port: 8787, logRequests: false, cf: false,
  resourcePersistencePath: path.join(data, 'v3'),
  d1Databases: { DB: '00000000-0000-0000-0000-000000000001' },
  durableObjects: { JOB_QUEUE: { className: 'ProbeQueue', useSQLite: true }, STATUS_COLLECTOR: { className: 'StatusCollector', useSQLite: true } },
  bindings: { APP_ENV: 'development', LOCAL_HTTP_PORT: localPort, ADMIN_PASSWORD, SEO_INDEXING: 'false', TRUST_SITES_IDENTITY: 'false' },
}));

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await mf.dispose();
}
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void close().then(() => process.exit(0)); });

try {
  const db = await mf.getD1Database('DB');
  await db.prepare('CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)').run();
  const { results } = await db.prepare('SELECT name FROM d1_migrations').all();
  const applied = new Set(results.map(row => row.name));
  for (const name of (await readdir('drizzle')).filter(name => /^\d+.*\.sql$/.test(name)).sort()) {
    if (applied.has(name)) continue;
    const sql = await readFile(path.join('drizzle', name), 'utf8');
    const statements = sql.split('--> statement-breakpoint').map(sql => sql.trim()).filter(Boolean);
    await db.batch([...statements.map(sql => db.prepare(sql)), db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(name)]);
    console.log('Applied database migration:', name);
  }
  await mf.ready;
  console.log(`MollyProbe ready on container port 8787; local port ${localPort}.`);
} catch (error) {
  await close();
  throw error;
}
