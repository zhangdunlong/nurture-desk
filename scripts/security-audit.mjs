#!/usr/bin/env node
/**
 * 安全审计：对着真实 deploy/server.py 起一个隔离实例，用真实 HTTP 请求打。
 *
 * 只测「能实证的东西」——每一条断言都在这里跑出真实响应，
 * 结论才是 Confirmed，而不是读代码猜出来的「疑似」。
 *
 * 用法：node scripts/security-audit.mjs
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
/* 跨域白名单与来源断言都取同一份站点配置，避免换了域名这份审计自己失效 */
import { SITE_PRIMARY_HOST, SITE_ORIGIN_SUFFIX } from './lib/site.mjs';

const PORT = 8813;
const BASE = 'http://127.0.0.1:' + PORT;
const TMP = path.join(os.tmpdir(), 'wb-sec-audit-' + Date.now());
const DATA = path.join(TMP, 'data');
const ROOT = path.join(process.cwd(), 'deploy', 'www');

fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(ROOT, { recursive: true });

let pass = 0, fail = 0;
const findings = [];
function check(name, cond, detail, note) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + String(detail).slice(0, 240) : '')); }
  return cond;
}
function finding(id, sev, title, evidence) {
  findings.push({ id, sev, title, evidence });
  console.log('  [!] ' + sev + ' ' + id + ' ' + title);
}

async function api(p, opt = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (opt.token) headers.Authorization = 'Bearer ' + opt.token;
  if (opt.headers) Object.assign(headers, opt.headers);
  const r = await fetch(BASE + p, {
    method: opt.method || 'GET',
    headers,
    body: opt.body !== undefined ? (typeof opt.body === 'string' ? opt.body : JSON.stringify(opt.body)) : undefined,
    cache: 'no-store',
  });
  let data = null;
  try { data = await r.json(); } catch { data = null; }
  return { status: r.status, data: data || {}, headers: r.headers };
}

/** 原始请求：绕开 fetch 的 URL 规范化，才能测 /../ 这类穿越 */
function rawGet(rawPath) {
  return new Promise((resolve, reject) => {
    const s = net.connect(PORT, '127.0.0.1', () => {
      s.write('GET ' + rawPath + ' HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
    });
    let buf = '';
    s.setEncoding('utf8');
    s.on('data', (d) => { buf += d; });
    s.on('end', () => {
      const status = Number((buf.match(/^HTTP\/1\.[01] (\d+)/) || [])[1] || 0);
      const body = buf.split('\r\n\r\n').slice(1).join('\r\n\r\n');
      resolve({ status, body });
    });
    s.on('error', reject);
  });
}

function reg(u, p, regCode, invite, device) {
  return api('/api/auth/register', {
    method: 'POST',
    body: { username: u, password: p, displayName: u, regCode, invite, device: device || 'audit' },
  });
}

// ---------- 起隔离实例 ----------
console.log('== 启动隔离实例 :' + PORT + ' （数据 ' + DATA + '） ==');
const env = {
  ...process.env,
  WORKBENCH_PORT: String(PORT),
  WORKBENCH_DATA: DATA,
  WORKBENCH_ROOT: ROOT,
  WORKBENCH_ALLOW_ORIGIN: SITE_ORIGIN_SUFFIX,
  PYTHONIOENCODING: 'utf-8',
  WORKBENCH_STRICT_PORT: '1',
};
const srv = spawn('python', [path.join(process.cwd(), 'deploy', 'server.py')], {
  env, cwd: path.join(process.cwd(), 'deploy'), stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
srv.stdout.on('data', (d) => { bootLog += d.toString(); });
srv.stderr.on('data', (d) => { bootLog += d.toString(); });

/* 审计中途挂了（连接被拒、服务端退出）时，光看 fetch failed 没法定位。
   把 Python 侧最后那段日志带出来 —— 它才是真正的原因所在。 */
function bail(e) {
  console.error('\n审计异常中断：' + (e && e.message ? e.message : e));
  const tail = bootLog.trim().slice(-2500);
  if (tail) {
    console.error('--- 服务端日志（尾 2500 字）---');
    console.error(tail);
    console.error('--- 日志结束 ---');
  } else {
    console.error('（服务端没有任何输出 —— 进程可能还没起来就被杀了）');
  }
  try { srv.kill(); } catch { /* 已退出 */ }
  process.exit(1);
}
process.on('uncaughtException', bail);
process.on('unhandledRejection', bail);

let up = false;
for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(BASE + '/healthz', { cache: 'no-store' });
    if (r.status === 200) { up = true; break; }
  } catch { /* 还没起来 */ }
  await new Promise((r) => setTimeout(r, 250));
}
if (!up) {
  console.log('实例没起来，日志：\n' + bootLog);
  process.exit(1);
}

function shutdown() {
  try { srv.kill('SIGTERM'); } catch { /* ignore */ }
  setTimeout(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } }, 300);
}
process.on('exit', shutdown);

try {
  // ================= 0. 令牌泄漏到日志 =================
  console.log('\n== 0. 启动日志里的秘密 ==');
  const leakNews = /\[news\] 推送令牌 [A-Za-z0-9_-]{20,}/.test(bootLog);
  const leakStory = /\[story\] 推送令牌 [A-Za-z0-9_-]{20,}/.test(bootLog);
  if (check('启动日志不含推送令牌（hmac 密钥）', !leakNews && !leakStory,
    'news=' + leakNews + ' story=' + leakStory)) { /* ok */ }
  else finding('SEC-01', 'Medium', '资讯/绘本推送令牌被明文打印进启动日志',
    'main() 里 print("[news] 推送令牌 " + t) / print("[story] 推送令牌 " + t)，日志落 /tmp/workbench.log');

  // ================= 1. 安全响应头 =================
  console.log('\n== 1. 安全响应头 ==');
  const hp = await fetch(BASE + '/', { cache: 'no-store' });
  const H = hp.headers;
  const need = {
    'x-content-type-options': 'nosniff',
    'x-frame-options': null,
    'content-security-policy': null,
    'referrer-policy': null,
    'strict-transport-security': null,
    'permissions-policy': null,
  };
  const missing = [];
  for (const k of Object.keys(need)) if (!H.get(k)) missing.push(k);
  if (check('静态页带 nosniff / 防点击劫持 / CSP', missing.length === 0, '缺失：' + missing.join(', '))) { /* ok */ }
  else finding('SEC-02', 'Medium', '全站缺失安全响应头', '缺失：' + missing.join(', ') + '（_send() 只发 Content-Type/Cache-Control/CORS）');

  const srvHdr = H.get('server') || '';
  if (check('不泄漏服务端版本', !/NurtureDesk\/[\d.]+/.test(srvHdr), srvHdr)) { /* ok */ }
  else finding('SEC-03', 'Low', 'Server 头泄漏产品与版本号', srvHdr + '（Handler.server_version）');

  // ================= 2. 跨域策略 =================
  console.log('\n== 2. 跨域策略 ==');
  const evil = await fetch(BASE + '/api/auth/status', { headers: { Origin: 'https://evil.example' }, cache: 'no-store' });
  check('陌生 Origin 拿不到 ACAO', !evil.headers.get('access-control-allow-origin'),
    'ACAO=' + evil.headers.get('access-control-allow-origin'));
  const ownOrigin = 'https://' + SITE_PRIMARY_HOST;
  const sub = await fetch(BASE + '/api/auth/status', { headers: { Origin: ownOrigin }, cache: 'no-store' });
  check('自家子域拿到回显 ACAO', sub.headers.get('access-control-allow-origin') === ownOrigin,
    'ACAO=' + sub.headers.get('access-control-allow-origin'));
  // 明文 http 的 Origin 是否也被放行（origin_allowed 只比 host，不比 scheme）
  const plain = await fetch(BASE + '/api/auth/status', { headers: { Origin: 'http://' + SITE_PRIMARY_HOST }, cache: 'no-store' });
  const plainAcao = plain.headers.get('access-control-allow-origin');
  if (check('明文 http Origin 不被放行', !plainAcao, 'ACAO=' + plainAcao)) { /* ok */ }
  else finding('SEC-04', 'Low', 'CORS 只比主机名不比协议，http:// 同域也被放行',
    'origin_allowed() 拆掉 scheme 后只比 host；http Origin 收到 ACAO=' + plainAcao);
  const cred = sub.headers.get('access-control-allow-credentials');
  if (check('Bearer 鉴权下不必发 Allow-Credentials', !cred, 'ACAO-Credentials=' + cred)) { /* ok */ }
  else finding('SEC-05', 'Low', '无 Cookie 会话却回 Access-Control-Allow-Credentials: true',
    '纯 Bearer token 架构，这条头没有用处，只是给白名单内子域多开了一分读权限');

  // /api/link/probe 会回一个布尔 cors，前端拿它判断「跨域配好了没有」。
  // 这是有意公开的最小信息（不泄漏具体白名单），不列为问题。

  // ================= 3. 未鉴权访问 =================
  console.log('\n== 3. 未鉴权访问（应全部 401） ==');
  const guarded = ['/api/state', '/api/auth/me', '/api/household', '/api/regcodes',
    '/api/files/list', '/api/backup/status', '/api/cloud/status', '/api/news', '/api/stories'];
  let open = [];
  for (const g of guarded) {
    const r = await api(g);
    if (r.status !== 401) open.push(g + '→' + r.status);
  }
  if (check('所有业务接口未登录一律 401', open.length === 0, open.join(', '))) { /* ok */ }
  else finding('SEC-06', 'Critical', '未鉴权可访问业务接口', open.join(', '));

  const st = await api('/api/auth/status');
  check('/api/auth/status 未登录不给家庭与成员', st.data.household === null, JSON.stringify(st.data.household).slice(0, 120));

  // ================= 4. 建档 + 越权 =================
  console.log('\n== 4. 建档与角色越权 ==');
  const o = await reg('owner1', 'abc123456', '', '');
  const ownerTok = o.data.token;
  const hhCode = (o.data.household || {}).code;
  check('发起人建档成功', o.status === 200 && !!ownerTok, JSON.stringify(o.data).slice(0, 160));

  const codesRes = await api('/api/regcodes', { token: ownerTok });
  const familyCode = (codesRes.data.codes || [])[0]?.code || '';
  const m = await reg('member1', 'abc123456', familyCode, hhCode);
  const memberTok = m.data.token;
  check('成员凭双码加入成功', m.status === 200 && !!memberTok, JSON.stringify(m.data).slice(0, 160));

  const memberOnlyForbidden = ['/api/regcodes', '/api/backup/status', '/api/cloud/status'];
  const leaked = [];
  for (const g of memberOnlyForbidden) {
    const r = await api(g, { token: memberTok });
    if (r.status !== 403) leaked.push(g + '→' + r.status);
  }
  if (check('成员访问 owner-only 接口一律 403', leaked.length === 0, leaked.join(', '))) { /* ok */ }
  else finding('SEC-07', 'High', '普通成员可访问主人专属接口', leaked.join(', '));

  const newCodeByMember = await api('/api/regcodes/new', { method: 'POST', token: memberTok, body: { kind: 'new' } });
  check('成员不能发「新家」名额', newCodeByMember.status === 403, 'status=' + newCodeByMember.status);

  // ================= 5. 家庭内成员可销毁发起人数据 =================
  console.log('\n== 5. 数据破坏面（mode=replace） ==');
  await api('/api/state', { method: 'POST', token: ownerTok, body: {
    events: [{ id: 'ev-owner-1', type: 'weight', at: '2026-12-01', updatedAt: '2026-12-01T00:00:00Z', by: 'owner1' }],
    profile: { name: '宝宝', updatedAt: '2026-12-01T00:00:00Z' } } });
  const before = await api('/api/state', { token: ownerTok });
  check('发起人写入 1 条记录', (before.data.events || []).length === 1, JSON.stringify(before.data.events).slice(0, 120));

  const wipe = await api('/api/state?mode=replace', { method: 'POST', token: memberTok,
    body: { events: [], profile: null } });
  const after = await api('/api/state', { token: ownerTok });
  const wiped = (after.data.events || []).length === 0;
  if (check('成员无法整库替换掉发起人的记录', !wiped, 'replace 返回 ' + wipe.status + '，剩余 ' + (after.data.events || []).length + ' 条')) { /* ok */ }
  else finding('SEC-08', 'High', '普通成员可整库覆盖（含清空）发起人的全部记录',
    'member POST /api/state?mode=replace {events:[],profile:null} → ' + wipe.status + '，发起人的事件被清零');

  // ================= 6. 跨家隔离 =================
  console.log('\n== 6. 跨家隔离 ==');
  const hostNew = await api('/api/regcodes/new', { method: 'POST', token: ownerTok, body: { kind: 'new', maxUses: 1 } });
  const otherNew = await reg('other1', 'abc123456', hostNew.data.code || '', '');
  const otherTok = otherNew.data.token;
  check('另一家建档成功', otherNew.status === 200 && !!otherTok, JSON.stringify(otherNew.data).slice(0, 160));
  const otherState = await api('/api/state', { token: otherTok });
  check('新家看不到本家记录', (otherState.data.events || []).length === 0, JSON.stringify(otherState.data.events).slice(0, 120));
  const otherMe = await api('/api/auth/me', { token: otherTok });
  const otherMembers = ((otherMe.data.household || {}).members || []).map((x) => x.username);
  check('新家成员名单不含本家人', !otherMembers.includes('owner1') && !otherMembers.includes('member1'), otherMembers.join(','));

  // ================= 7. 路径穿越 =================
  console.log('\n== 7. 路径穿越 ==');
  const trav = [
    '/../server.py', '/../data/users.json', '/..%2fserver.py',
    '/%2e%2e/%2e%2e/server.py', '/api/files/../../data/users.json',
    '/api/files/..%2f..%2fdata%2fusers.json', '/api/files/....//data/users.json',
  ];
  const holes = [];
  for (const t of trav) {
    const r = await rawGet(t);
    const body = (r.body || '').slice(0, 400);
    if (r.status === 200 && /(import |"users"|"household"|salt)/.test(body)) holes.push(t + '→' + r.status);
  }
  if (check('穿越请求拿不到 server.py / users.json', holes.length === 0, holes.join(', '))) { /* ok */ }
  else finding('SEC-09', 'Critical', '静态/照片接口存在路径穿越', holes.join(', '));

  // ================= 8. 信息泄漏与枚举 =================
  console.log('\n== 8. 信息泄漏与账号枚举 ==');
  // 注意：非首个账号必须先过注册码那一关才会到用户名查重，
  // 所以这里用一张真码测，否则测到的是「码不对」，不是枚举。
  // 真正的判据是：手里没有有效码的人，问不出「这个用户名在不在」。
  const enumNoCode = await reg('owner1', 'abc123456', 'ZZZZZZZZ', '');
  const leakedName = /已注册|不能用|已占用/.test(enumNoCode.data.error || '');
  if (check('无有效注册码时问不出用户名是否存在', enumNoCode.status === 403 && !leakedName,
    'status=' + enumNoCode.status + ' msg=' + (enumNoCode.data.error || ''))) { /* ok */ }
  else finding('SEC-10', 'Low', '未持码即可枚举用户名',
    enumNoCode.status + ' / ' + (enumNoCode.data.error || ''));

  const enumCodes = await api('/api/regcodes', { token: ownerTok });
  const enumCode = (enumCodes.data.codes || []).find((c) => c.remaining > 0)?.code || '';
  const enumRes = await reg('owner1', 'abc123456', enumCode, hhCode);
  // 持码人本来就能开号，重名提示牺牲一点点信息换取注册页可用性，是可接受的
  check('持码人遇到重名时提示已中性化', enumRes.status === 409 && !/已经注册过/.test(enumRes.data.error || ''),
    'status=' + enumRes.status + ' msg=' + (enumRes.data.error || ''));

  const loginBad = await api('/api/auth/login', { method: 'POST', body: { username: 'owner1', password: 'wrong-pw' } });
  const loginGhost = await api('/api/auth/login', { method: 'POST', body: { username: 'nobody-xyz', password: 'wrong-pw' } });
  check('登录不对用户名做区分', loginBad.status === loginGhost.status && loginBad.data.error === loginGhost.data.error,
    loginBad.status + '/' + loginBad.data.error + ' vs ' + loginGhost.status + '/' + loginGhost.data.error);

  // ================= 9. 输入配额 =================
  console.log('\n== 9. 写入配额 ==');
  const bigEvents = [];
  for (let i = 0; i < 20000; i++) bigEvents.push({ id: 'big-' + i, type: 'weight', at: '2026-12-01', updatedAt: '2026-12-01T00:00:00Z', pad: 'x'.repeat(60) });
  const bigBody = { events: bigEvents };
  const bigSize = Buffer.byteLength(JSON.stringify(bigBody));
  const t0 = Date.now();
  const big = await api('/api/state', { method: 'POST', token: ownerTok, body: bigBody });
  const dt = Date.now() - t0;
  const accepted = big.status === 200 && (big.data.total || 0) > 1000;
  if (check('单次写入不接受无上限的事件数组', !accepted, bigSize + 'B → ' + big.status + ' total=' + big.data.total + ' 耗时 ' + dt + 'ms')) { /* ok */ }
  else finding('SEC-11', 'Medium', '状态写入没有元素级配额（8MB 全收）',
    bigSize + ' 字节 / 2 万条事件被整包接受（' + big.status + '，total=' + big.data.total + '，' + dt + 'ms）');
  // 复原成一条，别影响后续
  await api('/api/state?mode=replace', { method: 'POST', token: ownerTok, body: {
    events: [{ id: 'ev-owner-1', type: 'weight', at: '2026-12-01', updatedAt: '2026-12-01T00:00:00Z' }],
    profile: { name: '宝宝', updatedAt: '2026-12-01T00:00:00Z' } } });

  // ================= 10. 邀请名额并发竞态 =================
  console.log('\n== 10. 邀请名额并发竞态 ==');
  const bigCodeRes = await api('/api/regcodes/new', { method: 'POST', token: ownerTok, body: { kind: 'family', maxUses: 10 } });
  const quotaCode = bigCodeRes.data.code;
  check('能发一张 10 人码', bigCodeRes.status === 200 && !!quotaCode, JSON.stringify(bigCodeRes.data).slice(0, 120));
  const hhAfter = await api('/api/auth/me', { token: ownerTok });
  const famCode2 = (hhAfter.data.household || {}).code;
  const race = [];
  for (let i = 0; i < 24; i++) race.push(reg('race' + i, 'abc123456', quotaCode, famCode2));
  const raceRes = await Promise.all(race);
  const wins = raceRes.filter((r) => r.status === 200 && r.data.ok).length;
  if (check('并发注册不超过码的名额（≤10）', wins <= 10, '实际成功 ' + wins + ' 个')) { /* ok */ }
  else finding('SEC-12', 'High', '邀请名额存在 TOCTOU 竞态，可被并发绕过',
    '一张 maxUses=10 的码，24 个并发注册成功 ' + wins + ' 个（read_users→改→write_users 无临界区）');

  // ================= 11. 登录限速放大（最后跑，会锁 IP） =================
  console.log('\n== 11. 登录限速的键 ==');
  for (let i = 0; i < 5; i++) {
    await api('/api/auth/login', { method: 'POST', body: { username: 'member1', password: 'bad-' + i } });
  }
  const victim = await api('/api/auth/login', { method: 'POST', body: { username: 'owner1', password: 'abc123456' } });
  // 换一个完全无关的账号也应被同一把锁拦住 —— 证明锁的键是连接来源而不是账号
  const victim2 = await api('/api/auth/login', { method: 'POST', body: { username: 'other1', password: 'abc123456' } });
  if (check('一个账号被爆破不影响其它账号正常登录', victim.status === 200 && victim2.status === 200,
    'member1 连错 5 次后：owner1→' + victim.status + ' other1→' + victim2.status)) { /* ok */ }
  else finding('SEC-13', 'Medium', '登录锁按连接来源分桶，反代后全站共用一把锁',
    'client_address[0] 在 cloudflared/Caddy 之后恒为 127.0.0.1；任一访客连错 5 次 → 全部用户 60 秒内无法登录（403/429=' + victim.status + '）');

  // ================= 12. 存储文件权限与密码策略 =================
  console.log('\n== 12. 敏感文件与口令策略 ==');
  const mode = (p) => {
    try { return '0' + (fs.statSync(p).mode & 0o777).toString(8); } catch { return 'n/a'; }
  };
  const usersMode = mode(path.join(DATA, 'users.json'));
  const sessMode = mode(path.join(DATA, 'sessions.json'));
  if (process.platform === 'win32') {
    // Windows 上 Node 的 stat 不返回 POSIX mode（普通文件一律显示 0666），
    // 看到 0666 不能当结论。这一条只能在手机 chroot 里用 `stat -c %a` 复核。
    console.log('  – 文件权限断言跳过（Windows 的 stat 无 POSIX 语义，需在手机上复核）');
  } else if (check('users.json / sessions.json 仅属主可读', usersMode === '0600' && sessMode === '0600',
    'users=' + usersMode + ' sessions=' + sessMode)) { /* ok */ }
  else finding('SEC-16', 'Medium', '账号/会话文件对同机其它用户可读',
    'users=' + usersMode + ' sessions=' + sessMode);
  const weak = await reg('weakpw', '123456', enumCode, hhCode);
  if (check('拒绝 6 位纯数字弱口令', weak.status !== 200, 'status=' + weak.status + ' msg=' + (weak.data.error || ''))) { /* ok */ }
  else finding('SEC-14', 'Medium', '口令策略过弱：6 位任意字符即通过（含 123456）',
    'pw=123456 注册成功 status=' + weak.status + '；PW_MIN=6 且无复杂度校验');

  // ================= 13. 会话卫生 =================
  console.log('\n== 13. 会话卫生 ==');
  const sessDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'sessions.json'), 'utf8'));
  const tokRec = sessDoc.sessions && sessDoc.sessions[ownerTok];
  check('会话记录不保存口令派生值', !tokRec || (!('hash' in tokRec) && !('salt' in tokRec)),
    JSON.stringify(tokRec || {}).slice(0, 120));
  const usersDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8'));
  const uw = usersDoc.users.owner1 || {};
  check('口令以 PBKDF2 哈希存储，无明文', !!uw.hash && !('password' in uw),
    'keys=' + Object.keys(uw).join(','));
  const rounds = (usersDoc.users.owner1 || {}).rounds || 0;
  if (check('新账号的 PBKDF2 迭代数 ≥ 260k 且落进记录', rounds >= 260000, 'rounds=' + rounds)) { /* ok */ }
  else finding('SEC-15', 'Low', 'PBKDF2 迭代数不足', 'rounds=' + rounds);

  // ================= 14. 老数据兼容（零迁移承诺） =================
  // 现网三个账号都还是 120k、没有 rounds 字段的老记录。加固如果让它们
  // 登不进来，就是「修安全问题把用户锁在门外」—— 必须先证伪这件事。
  console.log('\n== 14. 老格式口令哈希的兼容与升级 ==');
  const usersPath = path.join(DATA, 'users.json');
  const doc = JSON.parse(fs.readFileSync(usersPath, 'utf8'));
  const rec0 = doc.users.owner1;
  const newHashBefore = rec0.hash;
  delete rec0.rounds;
  rec0.hash = crypto.pbkdf2Sync('abc123456', Buffer.from(rec0.salt, 'hex'), 120000, 32, 'sha256').toString('hex');
  fs.writeFileSync(usersPath, JSON.stringify(doc, null, 2));

  const oldLogin = await api('/api/auth/login', {
    method: 'POST', body: { username: 'owner1', password: 'abc123456' },
  });
  if (check('老格式（无 rounds、120k）仍能正常登录', oldLogin.status === 200 && oldLogin.data.ok,
    'status=' + oldLogin.status + ' msg=' + (oldLogin.data.error || ''))) { /* ok */ }
  else finding('SEC-17', 'High', '加固后老账号无法登录（等于把现网用户锁在门外）',
    'status=' + oldLogin.status + ' / ' + (oldLogin.data.error || ''));

  const doc2 = JSON.parse(fs.readFileSync(usersPath, 'utf8'));
  const rec2 = doc2.users.owner1 || {};
  if (check('登录后哈希自动升到 260k 并写入 rounds',
    Number(rec2.rounds) >= 260000 && rec2.hash !== newHashBefore, 'rounds=' + rec2.rounds)) { /* ok */ }
  else finding('SEC-18', 'Low', '老哈希没有在登录后自动升级', 'rounds=' + rec2.rounds);

} catch (e) {
  console.log('\n审计异常中断：' + (e && e.stack || e));
  /* 光有 fetch failed 定位不了问题，把服务端最后那段日志一起带出来 */
  const tail = bootLog.trim().slice(-2500);
  console.log('--- 服务端日志（尾 2500 字）---');
  console.log(tail || '（服务端没有任何输出）');
  console.log('--- 日志结束 ---');
} finally {
  console.log('\n================ 汇总 ================');
  console.log('断言通过 ' + pass + ' / 失败 ' + fail);
  console.log('确认级发现 ' + findings.length + ' 条：');
  for (const f of findings) console.log('  ' + f.sev.padEnd(8) + f.id + '  ' + f.title);
  shutdown();
  setTimeout(() => process.exit(0), 500);
}
