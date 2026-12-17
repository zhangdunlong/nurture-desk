/**
 * 账号与双亲协作接口验收（对 deploy/server.py 直接发请求）。
 * 用法：node scripts/auth-api-check.mjs [base]
 * 不带 base 时自己起一个临时实例（全新 data 目录，跑完就扔），
 * 免得打到本机预览服务上那套真实数据 —— 那套数据里已经有账号，
 * 「首次注册免邀请码」这条根本没法验。
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF_RUN = !process.argv[2];
const PORT = '8806';
const BASE = process.argv[2] || 'http://127.0.0.1:' + PORT + '/';

let srv = null;
if (SELF_RUN) {
  const DATA = path.join(ROOT, '.tmp', 'auth-check-' + Date.now());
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

async function api(path, opts = {}) {
  const res = await fetch(BASE + path, {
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

const stamp = '2026-12-07T01:00:00Z';
const ev = (id, extra = {}) =>
  Object.assign(
    {
      id,
      type: 'todo',
      at: '2026-12-07T09:00',
      payload: { t: '产检' },
      createdAt: stamp,
      updatedAt: stamp,
      deviceId: 'check',
    },
    extra,
  );

// 用一条与任何人都无关的日期，避免把真实档案写进仓库
const sampleProfile = {
  lmp: '2026-03-02',
  eddSource: 'lmp',
  eddHistory: [],
  deviceName: 'check',
};

// 0. 干净状态
const st0 = await api('/api/auth/status');
check('status 未登录可读', st0.status === 200 && st0.json.authRequired === true);
check('status 报告尚无账号', st0.json.hasUsers === false, JSON.stringify(st0.json.hasUsers));
check('未登录 status 不给家庭信息', st0.json.household === null, JSON.stringify(st0.json.household));

// 1. 未登录不能读业务数据
const s0 = await api('/api/state');
check('未登录读 /api/state 返回 401', s0.status === 401, String(s0.status));

// 2. 首次注册免邀请码
const reg = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'mama', password: 'Auth#2026x', displayName: '妈妈', device: 'phone' },
});
check('首次注册成功', reg.status === 200 && reg.json.ok === true, JSON.stringify(reg.json));
const T1 = reg.json.token;
check('首个账号是 owner', reg.json.user && reg.json.user.role === 'owner', JSON.stringify(reg.json.user));
check('自动生成邀请码', Boolean(reg.json.household && reg.json.household.code), JSON.stringify(reg.json.household));
const code = reg.json.household.code;

// 3. 密码不入库：users.json 里不能出现明文
// （由调用方在 shell 里 grep 校验，这里只确认接口不回显密码）
check('接口不回显密码', JSON.stringify(reg.json).indexOf('Auth#2026x') < 0);

// 4. 带 token 才能读写
const st1 = await api('/api/auth/status', { token: T1 });
check('登录后 status 带回自己的家', Boolean(st1.json.household && st1.json.household.code), JSON.stringify(st1.json.household && st1.json.household.code));

const s1 = await api('/api/state', { token: T1 });
check('登录后可读 state', s1.status === 200 && Array.isArray(s1.json.events));

const w1 = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: { profile: sampleProfile, events: [ev('a1')] },
});
check('登录后可写 state', w1.status === 200 && w1.json.ok === true, JSON.stringify(w1.json));
check('写入返回 added=1', w1.json.added === 1, String(w1.json.added));

const s2 = await api('/api/state', { token: T1 });
check('客户端档案被原样保留', s2.json.profile && s2.json.profile.lmp === '2026-03-02', JSON.stringify(s2.json.profile));
check('事件自动补 by=mama', s2.json.events[0] && s2.json.events[0].by === 'mama', JSON.stringify(s2.json.events[0] && s2.json.events[0].by));

// 5. 邀请码：注册码 + 家庭码两道门
//    注册码先取发起人自动拿到的那两个（kind=family）
const rc0 = await api('/api/regcodes', { token: T1 });
const rcList0 = (rc0.json && rc0.json.codes) || [];
const rcUnused = rcList0.filter((c) => !c.used);
check('发起人自动拿到 2 个注册码', rcUnused.length === 2, JSON.stringify(rcList0));
check('注册码标明用途 family', rcUnused.every((c) => c.kind === 'family'), JSON.stringify(rcUnused.map((c) => c.kind)));
const RC1 = rcUnused[0].code;
const RC2 = rcUnused[1].code;

const bad = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'baba', password: 'Auth#2026x', invite: code, regCode: 'ZZZZZZZZ' },
});
check('错注册码注册被拒（403）', bad.status === 403, String(bad.status));

const badInvite = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'baba0', password: 'Auth#2026x', invite: 'AAAAAA', regCode: RC2 },
});
check('错家庭码注册被拒（403）', badInvite.status === 403, String(badInvite.status));

const reg2 = await api('/api/auth/register', {
  method: 'POST',
  body: {
    username: 'baba',
    password: 'Auth#2026x',
    displayName: '爸爸',
    invite: code,
    regCode: RC1,
    device: 'pad',
  },
});
check('对邀请码注册成功', reg2.status === 200 && reg2.json.ok === true, JSON.stringify(reg2.json));
check('第二个账号是 member', reg2.json.user && reg2.json.user.role === 'member', JSON.stringify(reg2.json.user));
check('加入的是同一个家', reg2.json.household && reg2.json.household.id === reg.json.household.id);
const T2 = reg2.json.token;

// 6. 双亲共享同一份数据
const s3 = await api('/api/state', { token: T2 });
check('另一位家长读到同一份档案', s3.json.profile && s3.json.profile.lmp === '2026-03-02');
check('另一位家长看到已有一条记录', s3.json.events.length === 1, String(s3.json.events.length));

const w2 = await api('/api/state', {
  method: 'POST',
  token: T2,
  body: { profile: sampleProfile, events: [ev('b1', { updatedAt: '2026-12-07T02:00:00Z' })] },
});
check('另一位家长可追加记录', w2.status === 200 && w2.json.added === 1, JSON.stringify(w2.json));

const s4 = await api('/api/state', { token: T1 });
const byOf = {};
for (const e of s4.json.events) byOf[e.id] = e.by;
check('两条记录各自署名', byOf.a1 === 'mama' && byOf.b1 === 'baba', JSON.stringify(byOf));

// 7. 合并语义：旧 updatedAt 不覆盖新的
await api('/api/state', {
  method: 'POST',
  token: T1,
  body: { profile: sampleProfile, events: [ev('a1', { updatedAt: stamp, payload: { t: '旧值' } })] },
});
const s5 = await api('/api/state', { token: T1 });
const a1 = s5.json.events.filter((e) => e.id === 'a1')[0];
check('旧版本不覆盖新版本', a1 && a1.by === 'mama', JSON.stringify(a1 && a1.by));

// 8. 家庭成员
const hh = await api('/api/household', { token: T1 });
check('家庭成员返回两位', hh.json.household.members.length === 2, JSON.stringify(hh.json.household.members));
check('家庭数据显示事件数', hh.json.household.state.events === 2, JSON.stringify(hh.json.household.state));

// 9. 换邀请码：owner 可以，member 不行
const rot = await api('/api/household/rotate', { method: 'POST', token: T1 });
check('owner 可换邀请码', rot.status === 200 && rot.json.code && rot.json.code !== code, JSON.stringify(rot.json));
const rot2 = await api('/api/household/rotate', { method: 'POST', token: T2 });
check('member 不能换邀请码（403）', rot2.status === 403, String(rot2.status));

// 10. 错误密码
const badpw = await api('/api/auth/login', { method: 'POST', body: { username: 'mama', password: 'nope' } });
check('错密码返回 401', badpw.status === 401, String(badpw.status));

// 11. 同一账号可多设备登录（手机 + 平板各一个 token）
const login2 = await api('/api/auth/login', { method: 'POST', body: { username: 'mama', password: 'Auth#2026x', device: 'pad' } });
check('同一账号可再次登录（多设备）', login2.status === 200 && login2.json.token !== T1, String(login2.status));
const s6 = await api('/api/state', { token: login2.json.token });
check('新设备同样能读数据', s6.status === 200 && s6.json.events.length === 2);

// 12. 注销后 token 失效
await api('/api/auth/logout', { method: 'POST', token: login2.json.token });
const s7 = await api('/api/state', { token: login2.json.token });
check('注销后 token 失效（401）', s7.status === 401, String(s7.status));

// 13. 伪造 token
const s8 = await api('/api/state', { token: 'forged-token-should-fail' });
check('伪造 token 无效（401）', s8.status === 401, String(s8.status));

// ------------------------------------------------------------------
// 14. 分享好友：两种名额
//     family 名额 = 加入我这个家    new 名额 = 对方开一个全新的家
// ------------------------------------------------------------------
const curHh = await api('/api/household', { token: T1 });
const curCode = curHh.json.household.code;
const myHid = curHh.json.household.id;
// 最早那个家的 id 故意留空串：老数据不迁移，继续用 data/state.json
check('最早的家 id 为空串（老数据不迁移）', myHid === '', JSON.stringify(myHid));
check('主人标记 isHost', curHh.json.household.isHost === true, String(curHh.json.household.isHost));

const mkNew = await api('/api/regcodes/new', { method: 'POST', token: T1, body: { kind: 'new' } });
check('主人可生成「新家」名额', mkNew.status === 200 && mkNew.json.kind === 'new', JSON.stringify(mkNew.json));
const NEWC = mkNew.json.code;

const mixed = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'friend0', password: 'Auth#2026x', regCode: NEWC, invite: curCode },
});
check('新家名额不接受家庭码（403）', mixed.status === 403, String(mixed.status));

const fr = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'friend', password: 'Auth#2026x', displayName: '朋友', regCode: NEWC },
});
check('新家名额免家庭码注册成功', fr.status === 200 && fr.json.ok === true, JSON.stringify(fr.json));
check('新家注册人成为发起人', fr.json.user && fr.json.user.role === 'owner', JSON.stringify(fr.json.user));
const TF = fr.json.token;
const hisHid = fr.json.household.id;
check('新家的家 id 与原家不同', Boolean(hisHid) && hisHid !== myHid, hisHid + ' vs ' + myHid);
const fs1 = await api('/api/state', { token: TF });
check('新家读不到原家记录', Array.isArray(fs1.json.events) && fs1.json.events.length === 0, JSON.stringify(fs1.json.events));
check('新家读不到原家档案', !fs1.json.profile, JSON.stringify(fs1.json.profile));

const fw = await api('/api/state', {
  method: 'POST',
  token: TF,
  body: { profile: { lmp: '2026-05-01', eddSource: 'lmp', eddHistory: [] }, events: [ev('f1')] },
});
check('新家可写自己的数据', fw.status === 200 && fw.json.added === 1, JSON.stringify(fw.json));

const ms1 = await api('/api/state', { token: T1 });
check('新家写入不影响原家条数', ms1.json.events.length === 2, String(ms1.json.events.length));
check('原家档案没被改写', ms1.json.profile && ms1.json.profile.lmp === '2026-03-02', JSON.stringify(ms1.json.profile));

const fhh1 = await api('/api/household', { token: TF });
check('新家成员只有自己', fhh1.json.household.members.length === 1, JSON.stringify(fhh1.json.household.members));
check('新家发起人不是 isHost', fhh1.json.household.isHost === false, String(fhh1.json.household.isHost));

const mhh1 = await api('/api/household', { token: T1 });
check(
  '原家成员里看不到朋友',
  mhh1.json.household.members.length === 2 &&
    !mhh1.json.household.members.some((m) => m.username === 'friend'),
  JSON.stringify(mhh1.json.household.members.map((m) => m.username)),
);

const frc = await api('/api/regcodes', { token: TF });
check('新家看不到别人发的注册码', frc.json.codes.length === 0, JSON.stringify(frc.json.codes));

const fnew = await api('/api/regcodes/new', { method: 'POST', token: TF, body: { kind: 'new' } });
check('非主人不能发新家名额（403）', fnew.status === 403, String(fnew.status));

const ffam = await api('/api/regcodes/new', { method: 'POST', token: TF, body: { kind: 'family' } });
check('新家发起人可发家庭名额', ffam.status === 200 && ffam.json.kind === 'family', JSON.stringify(ffam.json));

const f2 = await api('/api/auth/register', {
  method: 'POST',
  body: {
    username: 'friend2',
    password: 'Auth#2026x',
    regCode: ffam.json.code,
    invite: fhh1.json.household.code,
  },
});
check('朋友家的第二位成员注册成功', f2.status === 200 && f2.json.user.role === 'member', JSON.stringify(f2.json));
check('朋友家成员变成 2 人', (await api('/api/household', { token: TF })).json.household.members.length === 2);
check('原家成员仍是 2 人', (await api('/api/household', { token: T1 })).json.household.members.length === 2);

const frot = await api('/api/household/rotate', { method: 'POST', token: TF });
check('新家可换自己的家庭码', frot.status === 200 && frot.json.code, JSON.stringify(frot.json));
const mAgain = await api('/api/household', { token: T1 });
check('换朋友家的码不影响原家', mAgain.json.household.code === curCode, mAgain.json.household.code + ' vs ' + curCode);
check('换码后新家旧码失效', frot.json.code !== fhh1.json.household.code);

// ---- 15. 改自己的资料：称呼 / 密码 / 家名 ----

// 称呼：自己能改，改完成员列表里跟着变
const pn0 = await api('/api/auth/profile', { method: 'POST', token: T2, body: { displayName: '  爸爸(改)  ' } });
check('可改自己的称呼', pn0.status === 200 && pn0.json.user.displayName === '爸爸(改)', JSON.stringify(pn0.json));
const hh1 = await api('/api/household', { token: T1 });
const meInList = (hh1.json.household.members || []).filter((m) => m.username === 'baba');
check('成员列表里跟着改了', meInList.length === 1 && meInList[0].displayName === '爸爸(改)', JSON.stringify(meInList));

const pnEmpty = await api('/api/auth/profile', { method: 'POST', token: T2, body: { displayName: '   ' } });
check('称呼不能为空（400）', pnEmpty.status === 400, String(pnEmpty.status));
const pnLong = await api('/api/auth/profile', { method: 'POST', token: T2, body: { displayName: '一二三四五六七八九十一二三四五六七' } });
check('称呼超长被拒（400）', pnLong.status === 400, String(pnLong.status));
const pnAnon = await api('/api/auth/profile', { method: 'POST', body: { displayName: '路人' } });
check('未登录不能改称呼（401）', pnAnon.status === 401, String(pnAnon.status));

// 改称呼不能改到别人头上
const pnOther = await api('/api/auth/profile', { method: 'POST', token: T2, body: { displayName: '妈妈', username: 'mama' } });
const hh2 = await api('/api/household', { token: T1 });
const ownerName = (hh2.json.household.members || []).filter((m) => m.username === 'mama')[0];
check('改自己的称呼不会动到别人', ownerName && ownerName.displayName === '妈妈', JSON.stringify(ownerName));
check('多余字段被忽略、自己的称呼仍正常返回', pnOther.status === 200, JSON.stringify(pnOther.json));

// 密码：旧密码错 → 403；太短 → 400；成功后新密码能登录、旧密码不能、别的会话被踢
const pwBad = await api('/api/auth/password', { method: 'POST', token: T2, body: { oldPassword: 'nope', newPassword: 'newpw123' } });
check('旧密码不对被拒（403）', pwBad.status === 403, String(pwBad.status));
const pwShort = await api('/api/auth/password', { method: 'POST', token: T2, body: { oldPassword: 'Auth#2026x', newPassword: '123' } });
check('新密码太短被拒（400）', pwShort.status === 400, String(pwShort.status));

const padLogin = await api('/api/auth/login', { method: 'POST', body: { username: 'baba', password: 'Auth#2026x', device: 'pad2' } });
const T2b = padLogin.json.token;
const pwOk = await api('/api/auth/password', { method: 'POST', token: T2, body: { oldPassword: 'Auth#2026x', newPassword: 'newpw123' } });
check('改密码成功', pwOk.status === 200 && pwOk.json.ok === true, JSON.stringify(pwOk.json));
check('别的设备的会话被踢掉（401）', (await api('/api/state', { token: T2b })).status === 401);
check('当前这台还登着（200）', (await api('/api/state', { token: T2 })).status === 200);
check('旧密码不能再登录（401）', (await api('/api/auth/login', { method: 'POST', body: { username: 'baba', password: 'Auth#2026x' } })).status === 401);
const relogin = await api('/api/auth/login', { method: 'POST', body: { username: 'baba', password: 'newpw123' } });
check('新密码能登录', relogin.status === 200 && Boolean(relogin.json.token), String(relogin.status));

// 家名：只有发起人能改，改完别人读到的是新名字
const rnMember = await api('/api/household/rename', { method: 'POST', token: T2, body: { name: '成员改的名字' } });
check('成员不能改家名（403）', rnMember.status === 403, String(rnMember.status));
const rnEmpty = await api('/api/household/rename', { method: 'POST', token: T1, body: { name: ' ' } });
check('家名不能为空（400）', rnEmpty.status === 400, String(rnEmpty.status));
const rnLong = await api('/api/household/rename', { method: 'POST', token: T1, body: { name: '一二三四五六七八九十一二三' } });
check('家名超长被拒（400）', rnLong.status === 400, String(rnLong.status));
const rnOk = await api('/api/household/rename', { method: 'POST', token: T1, body: { name: '小满的家' } });
check('发起人能改家名', rnOk.status === 200 && rnOk.json.name === '小满的家', JSON.stringify(rnOk.json));
check('成员读到新家名', (await api('/api/household', { token: T2 })).json.household.name === '小满的家');
check('改家名不影响家庭码', (await api('/api/household', { token: T1 })).json.household.code === curCode);
const fRn = await api('/api/household/rename', { method: 'POST', token: TF, body: { name: '朋友的家' } });
check('朋友家改自己家的名字互不影响', fRn.status === 200 && (await api('/api/household', { token: T1 })).json.household.name === '小满的家');

// ---- 16. 直连地址接口已下线：真实 IPv6 不外露 ----
const netAnon = await api('/api/net');
check('未登录也拿不到直连地址（不再有该接口）', netAnon.status === 404, String(netAnon.status));
const net1 = await api('/api/net', { token: T1 });
check('登录后同样没有该接口', net1.status === 404, String(net1.status));
const hhState = await api('/api/household', { token: T1 });
check('家/账号接口里不含任何 IPv6 地址', !/[0-9a-f]{1,4}(:[0-9a-f]{1,4}){3,}/i.test(JSON.stringify(hhState.json)), JSON.stringify(hhState.json).slice(0, 200));

const passed = results.filter((r) => r.ok).length;
for (const r of results) if (!r.ok) console.log('[fail] ' + r.name + (r.detail ? ' → ' + r.detail : ''));
console.log('\n' + passed + '/' + results.length + ' 通过');
// 自己起的那个服务是子进程，不显式收掉的话 node 会一直挂着等它
if (srv) srv.kill();
if (fails.length) process.exit(1);
console.log('账号与协作接口验收通过');
process.exit(0);
