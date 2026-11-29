// Tencent relay_audit.py's completion markers and stream model checks, adapted to incremental SSE.
import type { Protocol } from '../../shared/types';
export class StreamEvidence {
  private buffer=''; private decoder=new TextDecoder(); private models=new Set<string>();
  frames=0; completed=false; jsonErrors=0; finish?:string;
  constructor(private protocol:Protocol) {}
  consume(bytes:Uint8Array){this.buffer+=this.decoder.decode(bytes,{stream:true});const lines=this.buffer.split('\n');this.buffer=lines.pop()??'';for(const line of lines)this.line(line);}
  end(){this.buffer+=this.decoder.decode();if(this.buffer)this.line(this.buffer);this.buffer='';}
  private line(line:string){
    if(!line.startsWith('data:'))return;const text=line.slice(5).trim();if(!text)return;
    if(text==='[DONE]'){this.completed=true;return;}
    try {
      const d=JSON.parse(text);this.frames++;
      if(d.type==='response.completed'&&this.protocol==='responses'||d.type==='message_stop'&&this.protocol==='anthropic')this.completed=true;
      for(const m of [d.model,d.response?.model,d.message?.model])if(typeof m==='string'&&m.length<=200)this.models.add(m);
      this.finish=d.choices?.find((c:{finish_reason?:string})=>c.finish_reason)?.finish_reason??d.delta?.stop_reason??d.stop_reason??this.finish;
    }catch{this.jsonErrors++;}
  }
  snapshot(){return {frames:this.frames,completed:this.completed,jsonErrors:this.jsonErrors,models:[...this.models].sort()};}
}
