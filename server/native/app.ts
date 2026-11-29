import app, { type Env } from '../index';
import { serveWeb } from '../web';
import type { SeoEnvironment } from '../../shared/seo';
import { NativeQueue } from './queue';
import { NativeStatus } from './status';
import type { LocalDatabase } from './database';

type AssetMap=Parameters<typeof serveWeb>[2];
export function createNativeApp(db:LocalDatabase,configuration:Omit<Env,'DB'|'JOB_QUEUE'|'STATUS_COLLECTOR'>&SeoEnvironment,assets:AssetMap) {
  const queue=new NativeQueue(db.binding),status=new NativeStatus(db.binding);
  const namespace=(service:{fetch(request:Request):Promise<Response>})=>({
    idFromName:(name:string)=>name,
    get:()=>({fetch:(input:Request|string,init?:RequestInit)=>service.fetch(new Request(input,init))}),
  }) as unknown as DurableObjectNamespace;
  const env:Env&SeoEnvironment={...configuration,DB:db.binding,JOB_QUEUE:namespace(queue),STATUS_COLLECTOR:namespace(status)};
  return {
    queue,status,
    async fetch(request:Request) {
      const path=new URL(request.url).pathname;
      if(path==='/healthz')return Response.json({ok:queue.healthy,activeTasks:queue.activeCount,maxActiveTasks:6},{status:queue.healthy?200:503,headers:{'Cache-Control':'no-store'}});
      return path==='/api'||path.startsWith('/api/')?app.fetch(request,env):serveWeb(request,env,assets);
    },
    async start(){await queue.recover();status.start();},
    async close(){await Promise.all([queue.close(),status.close()]);db.close();},
  };
}
