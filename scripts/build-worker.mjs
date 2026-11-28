import { build } from 'esbuild';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const mime = {'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.ico':'image/x-icon','.txt':'text/plain; charset=utf-8','.json':'application/json','.xml':'application/xml; charset=utf-8'};
const assets = {};
async function walk(dir) {
  for (const entry of await readdir(dir, {withFileTypes:true})) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(file);
    else assets['/' + path.relative(path.join(root,'dist/client'),file).split(path.sep).join('/')] = [mime[path.extname(file)] || 'application/octet-stream', (await readFile(file)).toString('base64')];
  }
}
await walk(path.join(root, 'dist/client'));
await mkdir('dist/server', {recursive:true});
const code = `
import app from './server/index.ts';
export { ProbeQueue } from './server/queue.ts';
export { StatusCollector } from './server/status/collector.ts';
import { forwardGateway } from './server/gateway.ts';
import { serveWeb } from './server/web.ts';
const assets=${JSON.stringify(assets)};
export default {async fetch(request,env,ctx){
  const url=new URL(request.url);
  if(url.pathname==='/api'||url.pathname.startsWith('/api/')) {
    if(env.CORE_API_URL) return forwardGateway(request,env);
    return app.fetch(request,env,ctx);
  }
  return serveWeb(request,env,assets);
}};`;
await build({stdin:{contents:code,resolveDir:root,sourcefile:'worker-bundle.ts',loader:'ts'},outfile:'dist/server/index.js',bundle:true,format:'esm',loader:{'.bin':'binary'},platform:'browser',target:'es2022',minify:true,external:['node:*','cloudflare:*']});
// Cloudflare serves static files directly, avoiding Worker invocations and
// base64 decoding for images, CSS and JavaScript on the free plan.
const cloudCode = `
import app from './server/index.ts';
export { ProbeQueue } from './server/queue.ts';
export { StatusCollector } from './server/status/collector.ts';
import { serveWeb, productionHttpsRedirect } from './server/web.ts';
const assets=${JSON.stringify({'/index.html':assets['/index.html']})};
export default {async fetch(request,env,ctx){
  const redirect=productionHttpsRedirect(request,env);
  if(redirect)return redirect;
  const url=new URL(request.url);
  if(url.pathname==='/api'||url.pathname.startsWith('/api/')) return app.fetch(request,env,ctx);
  return serveWeb(request,env,assets);
}};`;
await build({stdin:{contents:cloudCode,resolveDir:root,sourcefile:'cloudflare-bundle.ts',loader:'ts'},outfile:'dist/server/cloudflare.js',bundle:true,format:'esm',loader:{'.bin':'binary'},platform:'browser',target:'es2022',minify:true,external:['node:*','cloudflare:*']});
await writeFile('dist/client/_headers',`/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n`);
await writeFile('dist/server/wrangler.json',JSON.stringify({name:'mollyprobe',main:'index.js',durable_objects:{bindings:[{name:'JOB_QUEUE',class_name:'ProbeQueue'},{name:'STATUS_COLLECTOR',class_name:'StatusCollector'}]},migrations:[{tag:'queue-v1',new_sqlite_classes:['ProbeQueue']},{tag:'status-v1',new_sqlite_classes:['StatusCollector']}],compatibility_date:'2026-11-28',compatibility_flags:['nodejs_compat'],d1_databases:[{binding:'DB',database_name:'molly-lens-local',database_id:'00000000-0000-0000-0000-000000000001',migrations_dir:'../../drizzle'}],vars:{APP_ENV:'development'}},null,2));
console.log('Built MollyProbe Worker.');
