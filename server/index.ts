import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import type { AdminOverview, Probe, ProbeResult, Run, RunProgress, Session, SiteConfig } from '../shared/types';
import { digest, summarize } from './probes';
import { AppError, normalizeBaseUrl } from './security';
import { lmPackage, lmPlan, lmScore, bankId, restoreLmComparison } from './lm-bank';
import { discoverModels, sampleLm } from './lm-provider';
export { ProbeQueue } from './queue';
export { StatusCollector } from './status/collector';
import { publicHistory, publicAddress, restoreJobMode } from './jobs';
import { compactReport, reportProgressSamples } from '../shared/report-summary';
import { engineCounts, engineVersion } from './engine-plan';
import { automaticReviewStatements, leaderboard, rankingOutcome, refreshReview } from './leaderboard';
import { changeAdminPasswordStatements, createAdminCredential, readAdminCredential, verifyAdminPassword } from './admin-auth';
import { applicationConfig, assertSurfaceOrigin, isApiRouteAllowed, resolveSurfaceContext, type SurfaceEnv, type SurfaceContext } from './surfaces';

export interface Env extends SurfaceEnv { DB: D1Database; JOB_QUEUE: DurableObjectNamespace; STATUS_COLLECTOR: DurableObjectNamespace; ADMIN_PASSWORD?: string; APP_ENV?: string; TRUST_SITES_IDENTITY?: string; }
interface Identity { sessionId: string; ownerId: string; isAdmin: boolean; identity: 'guest' | 'chatgpt'; }
interface StoredRun extends Run { probes: Probe[]; baselineResults?: ProbeResult[]; }
interface RunRow { id: string; owner_id: string; data: string; lock_token: string | null; lock_at: number | null; }
const app = new Hono<{ Bindings: Env; Variables: { identity: Identity; surfaceContext: SurfaceContext } }>();
const COOKIE = 'molly_session';
const MAX_AGE = 14 * 86400;
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const sessionShape = async (c: any): Promise<Session> => ({ isAdmin: c.get('identity').isAdmin, adminConfigured: !!await readAdminCredential(c.env.DB) || !!c.env.ADMIN_PASSWORD && c.env.ADMIN_PASSWORD.length >= 16, identity: c.get('identity').identity });
const apiKeySchema = z.string().min(1).max(4096).refine(v => !/[\r\n\x00]/.test(v), '密钥包含非法字符');
const connectionSchema = z.object({ baseUrl: z.string().max(2048), apiKey: apiKeySchema });
const jobSchema = z.object({parallel:z.boolean().optional(), id:z.string().uuid().default(() => crypto.randomUUID()), mode:z.enum(['quick','advanced','full']).default('quick'), apiKey:apiKeySchema,  providerName: z.string().trim().max(80).optional(), baseUrl: z.string().max(2048), model: z.string().trim().min(1).max(160) });

async function jsonBody(c: any): Promise<any> {
  if (!c.req.header('content-type')?.startsWith('application/json')) throw new AppError('请求必须使用 JSON。', 415);
  const reader = c.req.raw.body?.getReader();
  if (!reader) throw new AppError('请求体不能为空。');
  const decoder = new TextDecoder(); let raw = ''; let length = 0;
  try { while (true) { const { value, done } = await reader.read(); if (done) break; length += value.byteLength; if (length > 65536) { await reader.cancel(); throw new AppError('请求内容过大。', 413); } raw += decoder.decode(value, { stream: true }); } raw += decoder.decode(); } finally { reader.releaseLock(); }
  try { return JSON.parse(raw); } catch { throw new AppError('无效的 JSON 请求。'); }
}
async function limit(db: D1Database, key: string, max: number, seconds: number) {
  const bucket = Math.floor(Date.now() / (seconds * 1000));
  const id = `${key}:${bucket}`;
  const row = await db.prepare('INSERT INTO rate_limits (id, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count').bind(id, (bucket + 1) * seconds * 1000).first<{ count: number }>();
  if (row && row.count > max) throw new AppError('请求过于频繁，请稍后再试。', 429);
}
async function config(db: D1Database): Promise<SiteConfig> {
  const item = await db.prepare("SELECT value FROM settings WHERE id='site'").first<{ value: string }>();

  const saved = item ? JSON.parse(item.value) : {};
  if (saved.siteName === '茉莉鉴模型') saved.siteName = 'MollyProbe';
  return { siteName: 'MollyProbe', announcement: '', ...saved, minRankingSamples: 1, probeCount: engineCounts.full, quickProbeCount: 3 };
}
function updateMetrics(run: StoredRun) {
  if (run.packageId === bankId) {
    const fingerprint = lmScore(run);
    run.fingerprint = fingerprint;
    Object.assign(run, summarize(run.results, run.total, run.model, fingerprint));
    run.evidence = (run.claimedModel ? '' : '此模型名未匹配到库内参考。') + fingerprint.reasons.join(' ');
    return;
  }
  throw new AppError('历史基准不再执行，请新建检测，原始记录仍可查看。', 422);
}

function readStoredRun(row: RunRow): StoredRun {
  const run: StoredRun = JSON.parse(row.data);
  restoreJobMode(run);
  restoreLmComparison(run);
  return run;
}
function present(row: RunRow): Run {
  const data = readStoredRun(row);
  return { ...compactReport(data), baseUrl: publicAddress(data.baseUrl), locked: !!row.lock_token };
}
// Compatibility stepping keeps its evidence in memory, just like queued tasks.
const legacyRuns = new Map<string, StoredRun>();
async function ownedRun(c: any, allowAdminRead = false): Promise<RunRow> {
  const row = await c.env.DB.prepare('SELECT id, owner_id, data, lock_token, lock_at FROM runs WHERE id=?').bind(c.req.param('id')).first() as RunRow | null;
  if (!row || (row.owner_id !== c.get('identity').ownerId && !(allowAdminRead && c.get('identity').isAdmin))) throw new AppError('未找到该检测记录。', 404);
  return row;
}
async function saveRun(db: D1Database, run: StoredRun, lockToken?: string) {
  run.updatedAt = now();
  const sql = `UPDATE runs SET data=?, protocol=?, status=?, review_status=?, updated_at=?, lock_token=NULL, lock_at=NULL WHERE id=?${lockToken ? ' AND lock_token=?' : ' AND lock_token IS NULL'}`;
  const args = [JSON.stringify(compactReport(run)), run.protocol, run.status, run.reviewStatus, run.updatedAt, run.id, ...(lockToken ? [lockToken] : [])];
  const [result] = await db.batch([db.prepare(sql).bind(...args), ...automaticReviewStatements(db, run)]);
  if (!result.meta.changes) throw new AppError('记录状态已变化，请刷新后重试。', 409);
  if (run.status === 'completed') await refreshReview(db, run);
}
async function audit(c: any, action: string, subject: string) {
  await c.env.DB.prepare('INSERT INTO audit_log (id,actor,action,subject,created_at) VALUES (?,?,?,?,?)').bind(uuid(), c.get('identity').ownerId, action, subject, now()).run();
}

app.use('/api/*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Frame-Options', 'DENY');
  const surfaceContext = resolveSurfaceContext(c.req.raw, c.env);
  c.set('surfaceContext', surfaceContext);
  if (!isApiRouteAllowed(surfaceContext.surface, c.req.method, c.req.path)) throw new AppError('当前站点入口不提供该接口。', 403);
  assertSurfaceOrigin(c.req.raw, c.env, surfaceContext);
  if (c.req.path === '/api/application') return c.json(applicationConfig(c.req.raw, c.env, surfaceContext.surface));
  if (!c.env.DB) throw new AppError('数据库尚未配置，请完成初始化。', 503);
  if (Number(c.req.header('content-length') || 0) > 65536) throw new AppError('请求内容过大。', 413);
  if (surfaceContext.surface === 'rank' || ['/api/config','/api/packages','/api/history','/api/job-modes','/api/status'].includes(c.req.path) || c.req.method === 'GET' && /^\/api\/runs\/[^/]+$/.test(c.req.path)) {
    c.set('identity', { sessionId: '', ownerId: 'public:rank', isAdmin: false, identity: 'guest' });
    await next();
    return;
  }
  const cookieName = surfaceContext.surface === "admin" ? "molly_admin_session" : COOKIE;
  const raw = getCookie(c, cookieName);
  const hash = raw && /^[a-f0-9]{64}$/.test(raw) ? await digest(raw) : null;
  let session = hash ? await c.env.DB.prepare('SELECT id,owner_id,role,admin_version FROM sessions WHERE id=? AND expires_at>?').bind(hash, Date.now()).first<{ id: string; owner_id: string; role: string; admin_version: string|null }>() : null;
  if (!session) {
    const ip = c.req.header('cf-connecting-ip') || 'local';
    await limit(c.env.DB, `session:${await digest(ip)}`, 120, 3600);
    const bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
    const value = Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
    const sessionId = await digest(value);
    session = { id: sessionId, owner_id: `guest:${uuid()}`, role: 'guest', admin_version:null };
    await c.env.DB.prepare('INSERT INTO sessions(id,owner_id,role,expires_at) VALUES(?,?,?,?)').bind(session.id, session.owner_id, session.role, Date.now() + MAX_AGE * 1000).run();
    await c.env.DB.batch([c.env.DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(Date.now()), c.env.DB.prepare('DELETE FROM rate_limits WHERE expires_at<?').bind(Date.now() - 3600000)]);
    setCookie(c, cookieName, value, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', maxAge: MAX_AGE, path: '/' });
  }
  if(session.role==='admin') {
    const stored=await readAdminCredential(c.env.DB);
    if(stored ? session.admin_version!==stored.version : !!session.admin_version && session.admin_version!=='bootstrap')session.role='guest';
  }
  const trustedUser = surfaceContext.surface === 'probe' && !surfaceContext.trustedGateway && c.env.TRUST_SITES_IDENTITY === 'true' && c.env.APP_ENV !== 'development' ? c.req.header('oai-authenticated-user-id') : null;
  c.set('identity', { sessionId: session.id, ownerId: trustedUser ? `chatgpt:${await digest(trustedUser)}` : session.owner_id, isAdmin: surfaceContext.surface === 'admin' && session.role === 'admin', identity: trustedUser ? 'chatgpt' : 'guest' });
  await next();
});
app.use('/api/admin/*', async (c, next) => {
  if (!['/api/admin/login','/api/admin/session'].includes(c.req.path) && !c.get('identity').isAdmin) throw new AppError('请先登录管理员账号。', 401);
  await next();
});
app.get('/api/admin/session', async c => c.json(await sessionShape(c)));
app.get('/api/session', async c => c.json(await sessionShape(c)));
app.get('/api/config', async c => c.json(await config(c.env.DB)));
app.get('/api/probes', async c => c.json({ probes: lmPlan('high').filter(p => p.enabled).map(({ id, name, category, description, quick }) => ({ id, name, category, description, quick })) }));
app.post('/api/admin/login', async c => {
  await limit(c.env.DB, `admin-ip:${await digest(c.req.header('cf-connecting-ip') || 'local')}`, 8, 900);
  const { password } = z.object({ password: z.string().max(4096) }).parse(await jsonBody(c));
  const stored=await readAdminCredential(c.env.DB);
  if (!stored && (!c.env.ADMIN_PASSWORD || c.env.ADMIN_PASSWORD.length < 16)) throw new AppError('管理员密码尚未配置，请在服务器设置至少 16 位 ADMIN_PASSWORD。', 503);
  if (!await verifyAdminPassword(password,stored,c.env.ADMIN_PASSWORD)) throw new AppError('管理员密码错误。', 401);
  const version=stored?.version??'bootstrap';
  const login=await c.env.DB.prepare(`UPDATE sessions SET role='admin',admin_version=? WHERE id=?
    AND COALESCE((SELECT version FROM admin_credentials WHERE id=1),'bootstrap')=?`)
    .bind(version,c.get('identity').sessionId,version).run();
  if(!login.meta.changes)throw new AppError('密码已更新，请重新登录。',409);
  c.get('identity').isAdmin = true;
  await audit(c, 'admin.login', 'session');
  return c.json(await sessionShape(c));
});
app.post('/api/admin/password', async c => {
  await limit(c.env.DB,`admin-password:${await digest(c.req.header('cf-connecting-ip')||'local')}`,5,900);
  const {currentPassword,newPassword,confirmPassword}=z.object({
    currentPassword:z.string().min(1).max(4096),newPassword:z.string().min(16).max(256),confirmPassword:z.string().max(256),
  }).parse(await jsonBody(c));
  if(newPassword!==confirmPassword)throw new AppError('两次输入的新密码不一致。',400);
  if(newPassword===currentPassword)throw new AppError('新密码不能与当前密码相同。',400);
  const stored=await readAdminCredential(c.env.DB);
  if(!await verifyAdminPassword(currentPassword,stored,c.env.ADMIN_PASSWORD))throw new AppError('当前密码错误。',400);
  const credential=await createAdminCredential(newPassword);
  const [changed]=await c.env.DB.batch(changeAdminPasswordStatements(c.env.DB,credential,stored?.version??'bootstrap',c.get('identity').sessionId,c.get('identity').ownerId));
  if(!changed.meta.changes)throw new AppError('密码已更新，请重新登录。',409);
  c.get('identity').isAdmin=false;
  deleteCookie(c,'molly_admin_session',{path:'/',httpOnly:true,secure:new URL(c.req.url).protocol==='https:',sameSite:'Strict'});
  return c.json(await sessionShape(c));
});
app.post('/api/admin/logout', async c => {
  await c.env.DB.prepare("UPDATE sessions SET role='guest' WHERE id=?").bind(c.get('identity').sessionId).run();
  c.get('identity').isAdmin = false;
  return c.json(await sessionShape(c));
});
app.post('/api/models', async c => {
  await limit(c.env.DB, `models:${c.get('identity').ownerId}`, 15, 300);
  const {baseUrl, apiKey} = connectionSchema.parse(await jsonBody(c));
  return c.json({ models: await discoverModels(baseUrl,apiKey) });
});
app.get('/api/packages', c => c.json({ packages: [lmPackage] }));
app.get('/api/baselines', async c => {
  const { results } = await c.env.DB.prepare('SELECT data FROM baselines ORDER BY created_at DESC').all<{ data: string }>();
  return c.json({ baselines: results.map(r => JSON.parse(r.data)) });
});
app.get('/api/history', async c => {
  const cookie = getCookie(c, COOKIE);
  const hash = cookie && /^[a-f0-9]{64}$/.test(cookie) ? await digest(cookie) : null;
  return c.json({records:await publicHistory(c.env.DB,hash)},200,{'Cache-Control':'private, no-store'});
});
app.get('/api/job-modes', c => c.json({...engineCounts,version:engineVersion}));
app.on('POST', ['/api/jobs','/api/runs'], async c => {
  const input = jobSchema.parse(await jsonBody(c));
  input.baseUrl = normalizeBaseUrl(input.baseUrl);
  if ([input.baseUrl,input.model,input.providerName || ''].some(v => v.includes(input.apiKey))) throw new AppError('地址、名称和模型不能包含 API Key。');
  const owner = c.get('identity').ownerId;
  await limit(c.env.DB, 'queue:' + owner, 30, 3600);
  const stub = c.env.JOB_QUEUE.get(c.env.JOB_QUEUE.idFromName('local-probe-queue'));
  const response = await stub.fetch('https://queue.internal/jobs', { method:'POST', body:JSON.stringify({input,owner}) });
  if (!response.ok) throw new AppError(response.status === 429 ? '队列已满，请稍后提交。' : '任务编号冲突，请重新提交。',response.status);
  return c.json(await response.json<{id:string}>(),202);
});
app.get('/api/runs', async c => {
  const { results } = await c.env.DB.prepare('SELECT id,owner_id,data,lock_token,lock_at FROM runs WHERE owner_id=? ORDER BY created_at DESC LIMIT 100').bind(c.get('identity').ownerId).all<RunRow>();
  return c.json({ runs: results.map(present) });
});
app.get('/api/runs/:id', async c => {
  const row = await c.env.DB.prepare('SELECT id,owner_id,data,lock_token,lock_at FROM runs WHERE id=?').bind(c.req.param('id')).first<RunRow>();
  if (!row) throw new AppError('未找到该检测记录。', 404);
  const run = present(row);
  c.header('Cache-Control', 'private, no-store');
  if (c.req.query('view') !== 'progress') return c.json(run);
  const progress: RunProgress = {
    model: run.model, completed: run.completed, completedAt: run.completedAt, total: run.total,
    queueState: run.queueState, queueError: run.queueError, sampling: reportProgressSamples(run), parallel: run.parallel,
    testResults: run.testResults,
    assessment: run.assessment,
    fingerprint: run.fingerprint && {verdict: run.fingerprint.verdict, model: run.fingerprint.model, claimed_model: run.fingerprint.claimed_model, valid_samples: run.fingerprint.valid_samples},
  };
  return c.json(progress);
});
app.post('/api/runs/:id/step', async c => {
  const { apiKey } = z.object({ apiKey: apiKeySchema }).parse(await jsonBody(c));
  await limit(c.env.DB, `step:${c.get('identity').ownerId}`, 500, 3600);
  const row = await ownedRun(c);
  const run = legacyRuns.get(row.id) ?? readStoredRun(row);
  if (run.mode) throw new AppError('排队任务由后端运行。', 409);
  if (run.status === 'completed' || run.status === 'cancelled') return c.json(present(row));
  if (!run.probes?.length) throw new AppError('历史检测已改为汇总报告，请重新发起检测。', 422);
  legacyRuns.set(run.id,run);
  if (row.lock_token) {
    if (row.lock_at && Date.now() - row.lock_at > 600000) {
      const probe = run.probes[run.completed];
      if (probe) {
        run.results.push({ probeId: probe.id, name: probe.name, category: probe.category, status: 'unknown', response: '', expected: probe.expected, passed: false, latencyMs: 0, inputTokens: null, outputTokens: null, reportedModel: null, error: '执行中断且未获得结果，计费状态未知。本题已跳过，不会自动重试。' });
        run.completed = run.results.length;
        run.status = run.completed === run.total ? 'completed' : 'running';
        if (run.status === 'completed') run.completedAt = now();
        updateMetrics(run);
        await saveRun(c.env.DB, run, row.lock_token);
      }
      return c.json(present({ ...row, data: JSON.stringify(run), lock_token: null }));
    }
    throw new AppError('上一题仍在执行，请稍后刷新；异常中断会在 10 分钟后跳过，避免重复扣费。', 409);
  }
  updateMetrics(run); // Verify pinned package compatibility before any billable request.
  const lock = uuid();
  const acquired = await c.env.DB.prepare("UPDATE runs SET lock_token=?,lock_at=?,status='running' WHERE id=? AND lock_token IS NULL AND status IN ('ready','running')").bind(lock, Date.now(), run.id).run();
  if (!acquired.meta.changes) throw new AppError('已有检测请求正在执行。', 409);
  let resultReceived = false;
  try {
    if (run.packageId !== bankId && run.protocol === 'auto') throw new AppError('历史检测记录缺少协议。', 422);
    const result = await sampleLm(run, apiKey, run.probes[run.completed]);
    resultReceived = true;
    if (new TextEncoder().encode(JSON.stringify(run)).byteLength + new TextEncoder().encode(JSON.stringify(result)).byteLength > 1048576) {
      result.status = 'error'; result.response = ''; result.error = '本次证据超过单记录 1 MiB 存储上限，未用于指纹评分。';
    }
    run.results.push(result); run.completed = run.results.length;
    run.status = run.completed === run.total ? 'completed' : 'running';
    if (run.status === 'completed') run.completedAt = now();
    updateMetrics(run);
    await saveRun(c.env.DB, run, lock);
    if (run.status === 'completed') legacyRuns.delete(run.id);
    return c.json(present({ ...row, data: JSON.stringify(run), lock_token: null }));
  } catch (error) {
    // Once an upstream request produced a result, keep the lease if persistence failed.
    // The stale-lease recovery records an unknown sample instead of sending it twice.
    if (!resultReceived) await c.env.DB.prepare('UPDATE runs SET lock_token=NULL,lock_at=NULL WHERE id=? AND lock_token=?').bind(run.id, lock).run();
    throw error;
  }
});
app.post('/api/runs/:id/cancel', async c => {
  const row = await ownedRun(c); const run = legacyRuns.get(row.id) ?? readStoredRun(row);
  if (run.mode) {
    const stub=c.env.JOB_QUEUE.get(c.env.JOB_QUEUE.idFromName('local-probe-queue'));
    const response=await stub.fetch('https://queue.internal/cancel',{method:'POST',body:JSON.stringify({id:run.id,owner:c.get('identity').ownerId})});
    if(!response.ok)throw new AppError('暂停请求未完成，请重试。',response.status);
    return c.json({id:run.id},202);
  }
  if (row.lock_token) throw new AppError('当前请求结束后才能停止检测。', 409);
  if (run.status !== 'completed') { run.status = 'cancelled'; await saveRun(c.env.DB, run); }
  legacyRuns.delete(run.id);
  return c.json(present({ ...row, data: JSON.stringify(run) }));
});
app.post('/api/runs/:id/submit', async c => {
  const row = await ownedRun(c); const run = readStoredRun(row);
  if(!['advanced','full'].includes(run.mode??''))throw new AppError('仅高级和完整测试可上榜。',422);
  if (rankingOutcome(run) === 'insufficient') throw new AppError('数据不足，未计入榜单。', 422);
  if (run.reviewStatus === 'rejected') throw new AppError('此记录已被管理员撤回。', 409);
  await saveRun(c.env.DB, run);
  return c.json(present({ ...row, data: JSON.stringify(run) }));
});
app.get('/api/status', async c => {
  const collector = c.env.STATUS_COLLECTOR.get(c.env.STATUS_COLLECTOR.idFromName('official-status'));
  const result = await collector.fetch('https://status.internal/');
  return c.json(await result.json());
});
app.get('/api/leaderboard', async c => c.json({ entries: await leaderboard(c.env.DB), minSamples: 1 }));
app.get('/api/admin/overview', async c => {
  const [{ results }, totals, baselineCount, siteConfig] = await Promise.all([
    c.env.DB.prepare('SELECT id,owner_id,data,lock_token,lock_at FROM runs ORDER BY created_at DESC LIMIT 200').all<RunRow>(),
    c.env.DB.prepare("SELECT COUNT(*) AS totalRuns,SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completedRuns,SUM(CASE WHEN review_status='pending' THEN 1 ELSE 0 END) AS pendingReviews FROM runs").first<any>(),
    c.env.DB.prepare('SELECT COUNT(*) AS count FROM baselines').first<{ count: number }>(), config(c.env.DB),
  ]);
  return c.json({ totalRuns: totals.totalRuns || 0, completedRuns: totals.completedRuns || 0, pendingReviews: totals.pendingReviews || 0, baselineCount: 1, runs: results.map(present), config: siteConfig } satisfies AdminOverview);
});
app.post('/api/admin/runs/:id/review', async c => {
  const { decision, note } = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(1000).default('') }).parse(await jsonBody(c));
  const row = await ownedRun(c, true); const run = readStoredRun(row);
  if (decision === 'approve') {
    if (run.reviewStatus !== 'pending' || rankingOutcome(run) === 'insufficient') throw new AppError('该记录不符合审核通过条件。', 422);
    await saveRun(c.env.DB, run);
    if ((run.reviewStatus as Run['reviewStatus']) !== 'approved') throw new AppError(run.reviewNote, 422);
  } else {
    if (!['pending', 'approved'].includes(run.reviewStatus)) throw new AppError('该记录没有待审核或已公开的状态。', 422);
    run.reviewStatus = 'rejected'; run.reviewNote = note; run.updatedAt = now();
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE ranking_receipts SET active=0 WHERE run_id=?").bind(run.id),
      c.env.DB.prepare("UPDATE runs SET review_status='rejected',data=?,updated_at=? WHERE id=? AND lock_token IS NULL")
        .bind(JSON.stringify(compactReport(run)),run.updatedAt,run.id),
    ]);
  }
  await audit(c, `review.${decision}`, run.id);
  return c.json(present({ ...row, data: JSON.stringify(run) }));
});
app.post('/api/admin/baselines', () => { throw new AppError('本版本使用公开指纹库，不接受自行生成的基准。', 405); });
app.delete('/api/admin/baselines/:id', () => { throw new AppError('公开指纹库随版本发布，不可从后台删除。', 405); });
app.get('/api/admin/probes', async c => c.json({ probes: lmPlan('high') }));
app.put('/api/admin/probes/:id', () => { throw new AppError('公开题库的题面、参数、采样计划与阈值不可单独修改，以保持校准有效。', 405); });
app.put('/api/admin/config', async c => {
  const body = z.object({ siteName: z.string().trim().min(1).max(60), announcement: z.string().max(500) }).parse(await jsonBody(c));
  await c.env.DB.prepare("INSERT INTO settings(id,value) VALUES('site',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").bind(JSON.stringify(body)).run();
  await audit(c, 'config.update', 'site');
  return c.json(await config(c.env.DB));
});
app.notFound(c => c.json({ error: '接口不存在。' }, 404));
app.onError((error, c) => {
  if (error instanceof AppError) return c.json({ error: error.message }, error.status as any);
  if (error instanceof z.ZodError) return c.json({ error: `输入有误：${error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('；')}` }, 400);
  // Never log bodies, API credentials, provider responses, or raw infrastructure errors.
  return c.json({ error: '服务暂时无法处理请求，请稍后重试；管理员可检查数据库迁移与绑定配置。' }, 500);
});
export default app;
