import type { StatusCategory } from '../../shared/status';
export interface StatusSource {url: string; fallbackUrls?:string[]; page: string; format: 'statuspage' | 'flashcat' | 'flashcat-json' | 'google'; expectedPage?: {id:number; domain:string}}
export const sources: Record<string,StatusSource> = {
  openai:{url:'https://status.openai.com/api/v2/summary.json',page:'https://status.openai.com/',format:'statuspage'},
  claude:{url:'https://status.claude.com/api/v2/summary.json',page:'https://status.claude.com/',format:'statuspage'},
  // Use the official same-origin API first. Its delegated CNAME endpoint is a
  // fallback for local networks with TLS failures; both require page identity.
  deepseek:{url:'https://status.deepseek.com/api/status-page/6410630422455/summary/active',fallbackUrls:['https://cn.statuspage.flashduty.com/api/status-page/6410630422455/summary/active'],page:'https://status.deepseek.com/',format:'flashcat-json',expectedPage:{id:6410630422455,domain:'status.deepseek.com'}},
  kimi:{url:'https://status.moonshot.cn/api/v2/summary.json',page:'https://status.moonshot.cn/',format:'statuspage'},
  minimax:{url:'https://status.minimax.io/api/status-page/7298962458181/summary/active',page:'https://status.minimax.io/',format:'flashcat-json',expectedPage:{id:7298962458181,domain:'status.minimax.io'}},
  mistral:{url:'https://status.mistral.ai/api/v2/summary.json',fallbackUrls:['https://status.mistral.ai/api/v2/components.json'],page:'https://status.mistral.ai/',format:'statuspage'},
  cohere:{url:'https://status.cohere.com/api/v2/summary.json',page:'https://status.cohere.com/',format:'statuspage'},
  perplexity:{url:'https://status.perplexity.com/api/v2/summary.json',page:'https://status.perplexity.com/',format:'statuspage'},
  github:{url:'https://www.githubstatus.com/api/v2/summary.json',page:'https://www.githubstatus.com/',format:'statuspage'},
  // Native feed requested by status.x.ai. Shared by Grok and Cursor.
  xai:{url:'https://data.x.ai/status/summary.json',page:'https://status.x.ai/',format:'statuspage'},
  windsurf:{url:'https://status.windsurf.com/api/v2/summary.json',page:'https://status.windsurf.com/',format:'statuspage'},
  gcp:{url:'https://status.cloud.google.com/incidents.json',page:'https://status.cloud.google.com/',format:'google'},
  workspace:{url:'https://www.google.com/appsstatus/dashboard/incidents.json',page:'https://www.google.com/appsstatus/dashboard/',format:'google'},
};
export interface ServiceDefinition {label:string; source?:string; match?:RegExp; products?:string[]}
export interface ProviderDefinition {id:string; name:string; region:'china'|'global'; website:string; services:Partial<Record<StatusCategory,ServiceDefinition>>}
const service = (label:string, source?:string, match?:RegExp, products?:string[]): ServiceDefinition => ({label,source,match,products});
// Only confirmed product-specific feeds are mapped. No homepage reachability
// check, cloud-wide green banner, or third-party relay result stands in for health.
export const providers: ProviderDefinition[] = [
  {id:'openai',name:'OpenAI',region:'global',website:'https://openai.com/',services:{
    api:service('OpenAI API','openai',/^(Chat Completions|Responses|Agents|Decisions|Embeddings|Images|Audio|Realtime|Batch|Fine-tuning|Moderations|Files)$/i),
    chat:service('ChatGPT','openai',/^(Conversations|Search|File uploads|Voice mode|GPTs|Image Generation|Deep Research)$/i),
    work:service('Codex · ChatGPT Work','openai',/Codex|ChatGPT Work/i)}},
  {id:'anthropic',name:'Anthropic',region:'global',website:'https://www.anthropic.com/',services:{
    api:service('Claude API','claude',/^Claude API/),chat:service('Claude · claude.ai','claude',/^claude\.ai$/),work:service('Claude Code · Cowork','claude',/^Claude (Code|Cowork)$/)}},
  {id:'google',name:'Google',region:'global',website:'https://gemini.google.com/',services:{
    api:service('Vertex AI Gemini','gcp',undefined,['Vertex Gemini API','Vertex AI','Gemini on Agent Platform']),
    chat:service('Gemini · Workspace','workspace',undefined,['Gemini']),
    work:service('Code Assist · Antigravity 企业版','gcp',undefined,['Gemini Code Assist','Google Antigravity for enterprises'])}},
  {id:'deepseek',name:'DeepSeek',region:'china',website:'https://www.deepseek.com/',services:{
    api:service('DeepSeek API','deepseek',/API服务/),chat:service('DeepSeek','deepseek',/对话服务|上传文件服务|搜索服务/)}},
  {id:'kimi',name:'月之暗面 · Kimi',region:'china',website:'https://www.kimi.com/',services:{
    api:service('Moonshot API','kimi',/^SaaS \/ Open API$/),chat:service('Kimi','kimi',/^Kimi(?: \/|$)/),work:service('Kimi Code','kimi',/^Kimi Code(?: \/|$)/)}},
  {id:'minimax',name:'MiniMax',region:'china',website:'https://www.minimax.io/',services:{api:service('MiniMax API（国际）','minimax',/文本模型|Text Models|语音合成|图片生成|Hailuo|H3 系列/)}},
  {id:'xai',name:'xAI · Grok',region:'global',website:'https://x.ai/',services:{api:service('Grok API','xai',/^Grok API: (?!Console$)/),chat:service('Grok','xai',/^Grok: (grok\.com|Imagine|Voice)$/),work:service('Grok Build · Grok Bot','xai',/^Grok Build and Cursor:|^Grok Bot(?::|$)/)}},
  {id:'mistral',name:'Mistral',region:'global',website:'https://mistral.ai/',services:{api:service('Mistral API','mistral',/API$/i),chat:service('Le Chat'),work:service('Vibe','mistral',/^Vibe$/)}},
  {id:'cohere',name:'Cohere',region:'global',website:'https://cohere.com/',services:{api:service('Cohere API','cohere',/All Endpoints|All Models|command|embed|rerank|aya/i)}},
  {id:'perplexity',name:'Perplexity',region:'global',website:'https://www.perplexity.ai/',services:{api:service('Sonar API','perplexity',/^API$/),chat:service('Perplexity','perplexity',/^Website$/),work:service('Computer','perplexity',/^Computer$/)}},
  {id:'github',name:'GitHub',region:'global',website:'https://github.com/features/copilot',services:{work:service('GitHub Copilot','github',/^Copilot/)}},
  {id:'cursor',name:'Cursor',region:'global',website:'https://cursor.com/',services:{work:service('Cursor','xai',/^Grok Build and Cursor:|^Third-party Model Providers$/)}},
  {id:'windsurf',name:'Windsurf',region:'global',website:'https://windsurf.com/',services:{work:service('Windsurf','windsurf',/^Cascade$|^Windsurf Tab$/)}},
];
