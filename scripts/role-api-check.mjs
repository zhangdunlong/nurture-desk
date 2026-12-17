/**
 * 只读成员（viewer）接口验收（对 deploy/server.py 直接发请求）。
 * 用法：node scripts/role-api-check.mjs [base]
 * 不带 base 时自己起一个临时实例（全新 data 目录，跑完就扔）。
 *
 * 验的是权限边界：
 *  - 只有家庭发起人能把同家成员切成只读 / 改回成员；不能改自己、不能改发起人、不能改别家账号
 *  - 只读成员：读接口 200（状态 / 成员 / 自己 / 照片清单），写接口一律 403（记录、替换、传图、删图、抓取）
 *  - 改回成员后恢复可写；登录态/成员列表里的 role 同步反映
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF_RUN = !process.argv[2];
const PORT = '8808';
const BASE = process.argv[2] || 'http://127.0.0.1:' + PORT + '/';

let srv = null;
if (SELF_RUN) {
  const DATA = path.join(ROOT, '.tmp', 'role-check-' + Date.now());
  mkdirSync(DATA, { recursive: true });
  srv = spawn(process.env.PYTHON || 'python', ['deploy/server.py'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      WORKBENCH_PORT: PORT,
      WORKBENCH_DATA: DATA,
      WORKBENCH_ROOT: path.join(ROOT, 'dist'),
      WORKBENCH_STRICT_PORT: '1',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stdout.on('data', function () {});
  srv.stderr.on('data', function () {});
  process.on('exit', function () {
    if (srv) srv.kill();
  });
  const limit = Date.now() + 15000;
  let up = false;
  while (Date.now() < limit) {
    try {
      const r = await fetch(BASE + 'healthz');
      if (r.ok) {
        up = true;
        break;
      }
    } catch {
      // 还没起来
    }
    await new Promise(function (r) {
      setTimeout(r, 200);
    });
  }
  if (!up) {
    console.log('[fail] 临时服务端没起来（端口 ' + PORT + ' 可能被占）');
    process.exit(1);
  }
}

const results = [];
const fails = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
  if (!ok) fails.push(name + (detail ? ' → ' + detail : ''));
}

async function api(p, opts = {}) {
  const res = await fetch(BASE + p, {
    method: opts.method || 'GET',
    headers: Object.assign(
      { 'Content-Type': 'application/json' },
      opts.token ? { Authorization: 'Bearer ' + opts.token } : {},
    ),
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

const sampleProfile = {
  lmp: '2026-03-02',
  eddSource: 'lmp',
  eddHistory: [],
  deviceName: 'role-check',
};

// ---- 1. 两个账号：发起人 mama + 成员 baba；再开一个别家的 owner ----
const reg = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'mama', password: 'Role#2026x', displayName: '妈妈', device: 'phone' },
});
check('注册发起人', reg.status === 200 && reg.json.user.role === 'owner', JSON.stringify(reg.json));
const T1 = reg.json.token;
const code = reg.json.household.code;
const rcs = (await api('/api/regcodes', { token: T1 })).json.codes || [];
const RC = rcs.filter((c) => !c.used)[0].code;
const reg2 = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'baba', password: 'Role#2026x', displayName: '爸爸', invite: code, regCode: RC, device: 'pad' },
});
check('注册成员', reg2.status === 200 && reg2.json.user.role === 'member', JSON.stringify(reg2.json));
const T2 = reg2.json.token;

const newCode = await api('/api/regcodes/new', { method: 'POST', token: T1, body: { kind: 'new', maxUses: 1 } });
check('发起人可发「新家」名额', newCode.status === 200 && newCode.json.code, JSON.stringify(newCode.json));
const reg3 = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'xin', password: 'Role#2026x', displayName: '别家', invite: '', regCode: newCode.json.code, device: 'pc' },
});
check('别家账号注册成功', reg3.status === 200 && reg3.json.user.role === 'owner', JSON.stringify(reg3.json));
const T3 = reg3.json.token;

// 发起人先写一条记录，后面验证只读成员读得到
const w0 = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [{ id: 'ev1', type: 'note', at: '2026-12-17T08:00:00Z', updatedAt: '2026-12-17T08:00:00Z', payload: { text: '妈妈的记录' } }],
  },
});
check('发起人先写一条记录', w0.status === 200 && w0.json.ok === true, JSON.stringify(w0.json));

// ---- 2. 权限边界：谁能调 member-role ----
check(
  '未登录调 member-role 401',
  (await api('/api/household/member-role', { method: 'POST', body: { username: 'baba', role: 'viewer' } })).status === 401,
);
check(
  '成员不能改别人权限（403）',
  (await api('/api/household/member-role', { method: 'POST', token: T2, body: { username: 'baba', role: 'viewer' } })).status === 403,
);
check(
  '发起人不能改自己（400）',
  (await api('/api/household/member-role', { method: 'POST', token: T1, body: { username: 'mama', role: 'viewer' } })).status === 400,
);
check(
  '非法角色（400）',
  (await api('/api/household/member-role', { method: 'POST', token: T1, body: { username: 'baba', role: 'admin' } })).status === 400,
);
check(
  '不能改别家账号（404）',
  (await api('/api/household/member-role', { method: 'POST', token: T1, body: { username: 'xin', role: 'viewer' } })).status === 404,
);
check(
  '不能把别人设成发起人（400）',
  (await api('/api/household/member-role', { method: 'POST', token: T1, body: { username: 'baba', role: 'owner' } })).status === 400,
);

// ---- 3. 发起人把 baba 设为只读 ----
const toViewer = await api('/api/household/member-role', {
  method: 'POST',
  token: T1,
  body: { username: 'baba', role: 'viewer' },
});
check(
  '发起人可把成员设为只读',
  toViewer.status === 200 && toViewer.json.user && toViewer.json.user.role === 'viewer',
  JSON.stringify(toViewer.json),
);

const st2 = await api('/api/auth/status', { token: T2 });
check('只读成员登录态带 role=viewer', st2.status === 200 && st2.json.user && st2.json.user.role === 'viewer', JSON.stringify(st2.json && st2.json.user));
const me2 = await api('/api/auth/me', { token: T2 });
check('只读成员 /auth/me 正常', me2.status === 200 && me2.json.user && me2.json.user.role === 'viewer', JSON.stringify(me2.json));
const hh = await api('/api/household', { token: T2 });
const hhBaba = ((hh.json && hh.json.household && hh.json.household.members) || []).filter((m) => m.username === 'baba')[0];
check('成员列表里 baba 是只读成员', hh.status === 200 && hhBaba && hhBaba.role === 'viewer', JSON.stringify(hhBaba));

// ---- 4. 只读成员：读得到，写不了 ----
const g2 = await api('/api/state', { token: T2 });
check(
  '只读成员能读同一份数据',
  g2.status === 200 && (g2.json.events || []).some((e) => e.id === 'ev1'),
  JSON.stringify({ status: g2.status, n: (g2.json && g2.json.events || []).length }),
);
const fl = await api('/api/files/list', { token: T2 });
check('只读成员能看照片清单', fl.status === 200, String(fl.status));

const wState = await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [{ id: 'ev2', type: 'note', at: '2026-12-17T09:00:00Z', updatedAt: '2026-12-17T09:00:00Z', payload: { text: '只读成员的记录' } }],
  },
});
check('只读成员写 state 被拒（403）', wState.status === 403, String(wState.status));
const wRep = await api('/api/state?mode=replace', {
  method: 'POST',
  token: T2,
  body: { profile: sampleProfile, events: [] },
});
check('只读成员整库替换被拒（403）', wRep.status === 403, String(wRep.status));
const wPut = await api('/api/files/put', {
  method: 'POST',
  token: T2,
  body: { meta: { kind: 'report' }, full: '', thumb: '' },
});
check('只读成员传照片被拒（403）', wPut.status === 403, String(wPut.status));
const wDel = await api('/api/files/del', {
  method: 'POST',
  token: T2,
  body: { ids: ['nope'] },
});
check('只读成员删照片被拒（403）', wDel.status === 403, String(wDel.status));
const wRef = await api('/api/stories/refresh', { method: 'POST', token: T2, body: {} });
check('只读成员触发抓取被拒（403）', wRef.status === 403, String(wRef.status));

const afterBlock = await api('/api/state', { token: T1 });
check(
  '被拒的写入没有落库',
  afterBlock.status === 200 &&
    !(afterBlock.json.events || []).some((e) => e.id === 'ev2') &&
    (afterBlock.json.events || []).some((e) => e.id === 'ev1'),
  JSON.stringify((afterBlock.json.events || []).map((e) => e.id)),
);

// 只读成员还能改自己的称呼（属于账号自身，不是家庭数据）
const rn = await api('/api/auth/profile', { method: 'POST', token: T2, body: { displayName: '爸爸只读' } });
check('只读成员可改自己的称呼', rn.status === 200 && rn.json.user.displayName === '爸爸只读', JSON.stringify(rn.json));

// 只读成员不能调 member-role
check(
  '只读成员不能调 member-role（403）',
  (await api('/api/household/member-role', { method: 'POST', token: T2, body: { username: 'baba', role: 'member' } })).status === 403,
);

// ---- 5. 发起人改回成员：恢复可写 ----
const toMember = await api('/api/household/member-role', {
  method: 'POST',
  token: T1,
  body: { username: 'baba', role: 'member' },
});
check(
  '发起人可把只读改回成员',
  toMember.status === 200 && toMember.json.user && toMember.json.user.role === 'member',
  JSON.stringify(toMember.json),
);
const st2b = await api('/api/auth/status', { token: T2 });
check('改回成员后登录态 role=member', st2b.status === 200 && st2b.json.user && st2b.json.user.role === 'member', JSON.stringify(st2b.json && st2b.json.user));
const wBack = await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [{ id: 'ev3', type: 'note', at: '2026-12-17T10:00:00Z', updatedAt: '2026-12-17T10:00:00Z', payload: { text: '改回成员后的记录' } }],
  },
});
check('改回成员后恢复可写', wBack.status === 200 && wBack.json.ok === true, JSON.stringify(wBack.json));
const afterBack = await api('/api/state', { token: T1 });
check(
  '改回成员的记录能落库',
  afterBack.status === 200 && (afterBack.json.events || []).some((e) => e.id === 'ev3'),
  JSON.stringify((afterBack.json.events || []).map((e) => e.id)),
);

// 发起人不能被成员降级；成员想改发起人也不行（403）
check(
  '成员不能改发起人权限（403）',
  (await api('/api/household/member-role', { method: 'POST', token: T2, body: { username: 'mama', role: 'viewer' } })).status === 403,
);

const passed = results.filter((r) => r.ok).length;
for (const r of results) if (!r.ok) console.log('[fail] ' + r.name + (r.detail ? ' → ' + r.detail : ''));
console.log('\n' + passed + '/' + results.length + ' 通过');
if (srv) srv.kill();
if (fails.length) process.exit(1);
console.log('只读成员接口验收通过');
process.exit(0);
