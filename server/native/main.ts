import { serve } from '@hono/node-server';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join, extname, relative } from 'node:path';
import { LocalDatabase, migrateLocal } from './database';
import { createNativeApp } from './app';
import type { Server } from 'node:http';
import { installPublicNetwork } from './network';
import { migrateReportStorage } from './report-migration';

const data=process.env.MOLLYPROBE_DATA_DIR||'/data';
const origin=new URL(process.env.PUBLIC_SITE_URL||'https://probe.example.com').origin;
const port=Number(process.env.PORT||8787);
if(!Number.isInteger(port)||port<1024||port>65535||!origin.startsWith('https://'))throw new Error('Invalid production configuration');
await mkdir(data,{recursive:true,mode:0o700});
const db=new LocalDatabase(join(data,'mollyprobe.sqlite'));
await migrateLocal(db,'drizzle');
await migrateReportStorage(db,join(data,'backups'));
if(!db.sqlite.prepare('SELECT id FROM admin_credentials LIMIT 1').get()&&(process.env.ADMIN_PASSWORD?.length??0)<16)throw new Error('Administrator credential missing');
const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.ico':'image/x-icon','.txt':'text/plain; charset=utf-8','.json':'application/json','.xml':'application/xml','.woff2':'font/woff2'};
const assets:Parameters<typeof createNativeApp>[2]={};
async function loadAssets(dir:string){for(const entry of await readdir(dir,{withFileTypes:true})){const file=join(dir,entry.name);if(entry.isDirectory())await loadAssets(file);else assets['/'+relative('dist/client',file)]=[types[extname(file)]||'application/octet-stream',(await readFile(file)).toString('base64')];}}
await loadAssets('dist/client');
const runtime=createNativeApp(db,{
  APP_ENV:'production',APP_LAYOUT:'unified',APP_SURFACE:'probe',APP_PROBE_URL:origin,PUBLIC_SITE_URL:origin,
  SEO_INDEXING:process.env.SEO_INDEXING==='false'?'false':'true',
  GOOGLE_SITE_VERIFICATION:process.env.GOOGLE_SITE_VERIFICATION,BING_SITE_VERIFICATION:process.env.BING_SITE_VERIFICATION,
  ADMIN_PASSWORD:process.env.ADMIN_PASSWORD,TRUST_SITES_IDENTITY:'false',
},assets);
const network=installPublicNetwork();
await runtime.start();
const server=serve({port,hostname:process.env.HOST||'0.0.0.0',fetch:request=>{
  const url=new URL(request.url),canonical=new URL(url.pathname+url.search,origin);
  // Production binds only to the local reverse proxy. Never honor client-supplied
  // forwarding headers for origin/CSRF; Nginx overwrites the client-IP header.
  return runtime.fetch(new Request(canonical,request));
}}) as Server;
server.requestTimeout=30000;server.headersTimeout=10000;
let closing=false;
async function close(){if(closing)return;closing=true;server.close();await runtime.close();await network.close();process.exit(0);}
process.once('SIGTERM',()=>void close());process.once('SIGINT',()=>void close());
console.log(`MollyProbe ready on port ${port}, max active tasks: 6`);
