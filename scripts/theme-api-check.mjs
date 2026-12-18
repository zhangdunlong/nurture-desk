/**
 * 主题同步接口验收（对 deploy/server.py 直接发请求）。
 * 用法：node scripts/theme-api-check.mjs [base]
 * 不带 base 时自己起一个临时实例（全新 data 目录，跑完就扔）。
 *
 * 验的是主题随 /api/state 同步的服务端规则：
 *  - 只收调用者自己的条目（写别人的忽略）
 *  - 白名单：背景/主色预设 + 对比度达标的自定义色 + 合法 data:image；scrim/blur 夹到范围
 *  - 时间戳取新：旧的不覆盖新的；没有时间戳用服务端时间补
 *  - 「恢复默认」的空墓碑能压过旧主题；不传 theme 时保留原值
 *  - GET /api/state 只回调用者自己的主题（不把别人的背景图带回去）
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF_RUN = !process.argv[2];
const PORT = '8815';
const BASE = process.argv[2] || 'http://127.0.0.1:' + PORT + '/';
const DATA = path.join(ROOT, '.tmp', 'theme-api-' + Date.now());
mkdirSync(DATA, { recursive: true });

let srv = null;
if (SELF_RUN) {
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
    } catch (e) {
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
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
  if (!ok) fails.push(name);
}

async function api(p, opts = {}) {
  const res = await fetch(BASE + p.replace(/^\//, ''), {
    method: opts.method || 'GET',
    headers: Object.assign(
      { 'Content-Type': 'application/json' },
      opts.token ? { Authorization: 'Bearer ' + opts.token } : {}
    ),
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch (e) {
    json = null;
  }
  return { status: res.status, json: json };
}

const PW = 'Theme#2026x';
const TINY = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const sampleProfile = { lmp: '2026-03-02', eddSource: 'lmp', eddHistory: [], deviceName: 'theme-api' };

/* 1. 两个账号：发起人 mama + 成员 baba */
const reg = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'mama', password: PW, displayName: '妈妈', device: 'phone' },
});
check('注册发起人', reg.status === 200 && reg.json.user.role === 'owner', String(reg.status));
const T1 = reg.json.token;
const hh = reg.json.household.code;
const rcs = (await api('/api/regcodes', { token: T1 })).json.codes || [];
const RC = rcs.filter(function (c) {
  return !c.used;
})[0].code;
const reg2 = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'baba', password: PW, displayName: '爸爸', invite: hh, regCode: RC, device: 'pad' },
});
check('注册成员', reg2.status === 200 && reg2.json.user.role === 'member', String(reg2.status));
const T2 = reg2.json.token;

/* 2. 新家 /api/state 自带空 theme（老客户端兼容） */
const s0 = await api('/api/state', { token: T1 });
check('新家 state 带空 theme', s0.status === 200 && s0.json.theme && s0.json.theme.users && Object.keys(s0.json.theme.users).length === 0, JSON.stringify(s0.json && s0.json.theme));

/* 3. 发起人写自己的主题（夹到范围的 scrim、忽略越权条目） */
const w1 = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    theme: {
      users: {
        mama: {
          bg: 'mint',
          accent: 'forest',
          image: TINY,
          scrim: 999,
          blur: -3,
          updatedAt: '2026-12-10T10:00:00Z',
        },
        baba: { bg: 'rose', updatedAt: '2026-12-10T10:00:00Z' },
        evil: { bg: 'sky', updatedAt: '2026-12-10T10:00:00Z' },
      },
    },
  },
});
check('发起人可以写 state + theme', w1.status === 200 && w1.json.ok === true, JSON.stringify(w1.json));
const s1 = await api('/api/state', { token: T1 });
const t1 = (s1.json.theme && s1.json.theme.users) || {};
check(
  'mama 的主题被保存（预设/背景图都在）',
  t1.mama && t1.mama.bg === 'mint' && t1.mama.accent === 'forest' && t1.mama.image === TINY,
  JSON.stringify(Object.keys(t1.mama || {}))
);
check('scrim 夹到 80、blur 夹到 0', t1.mama && t1.mama.scrim === 80 && t1.mama.blur === 0, JSON.stringify([t1.mama && t1.mama.scrim, t1.mama && t1.mama.blur]));
check('mama 不能顺手写别人的主题', !t1.baba && !t1.evil, JSON.stringify(Object.keys(t1)));
check('by 记真实调用者', t1.mama && t1.mama.by === 'mama', t1.mama && t1.mama.by);
check('GET 只回自己的主题（mama 看不到别人的）', Object.keys(t1).join(',') === 'mama', Object.keys(t1).join(','));
const s1b = await api('/api/state', { token: T2 });
const t1b = (s1b.json.theme && s1b.json.theme.users) || {};
check('baba 的 GET 里没有 mama 的主题', Object.keys(t1b).length === 0, JSON.stringify(t1b));

/* 4. 成员写自己的主题：各自独立 */
await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    theme: {
      users: {
        baba: { bg: 'rose', accent: 'plum', updatedAt: '2026-12-11T10:05:00Z' },
        mama: { bg: 'sky', updatedAt: '2026-12-30T23:59:59Z' },
      },
    },
  },
});
const s2 = await api('/api/state', { token: T2 });
const t2 = (s2.json.theme && s2.json.theme.users) || {};
check('成员可写自己的主题', t2.baba && t2.baba.bg === 'rose' && t2.baba.accent === 'plum', JSON.stringify(t2.baba));
check('成员不能改 mama 的主题', Object.keys(t2).join(',') === 'baba', Object.keys(t2).join(','));
const s2m = await api('/api/state', { token: T1 });
check('mama 的主题没被成员覆盖', s2m.json.theme.users.mama && s2m.json.theme.users.mama.bg === 'mint', JSON.stringify(s2m.json.theme.users.mama && s2m.json.theme.users.mama.bg));
const rawState = JSON.parse(readFileSync(path.join(DATA, 'state.json'), 'utf8'));
check(
  'state.json 里两个账号的主题都在（GET 过滤只影响返回）',
  rawState.theme && rawState.theme.users && rawState.theme.users.mama && rawState.theme.users.baba,
  JSON.stringify(rawState.theme && Object.keys(rawState.theme.users))
);

/* 5. 时间戳取新：旧的不覆盖新的 */
await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    theme: { users: { mama: { bg: 'sky', updatedAt: '2026-12-10T09:00:00Z' } } },
  },
});
const s3 = await api('/api/state', { token: T1 });
check('旧的主题不覆盖新的', s3.json.theme.users.mama && s3.json.theme.users.mama.bg === 'mint', JSON.stringify(s3.json.theme.users.mama && s3.json.theme.users.mama.bg));

await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    theme: { users: { mama: { bg: 'custom', bgColor: '#EEF4FA', accent: 'custom', accentColor: '#22357A', updatedAt: '2026-12-12T11:00:00Z' } } },
  },
});
const s4 = await api('/api/state', { token: T1 });
const m4 = s4.json.theme.users.mama;
check(
  '新的主题才覆盖，自定义色规整成小写',
  m4 && m4.bg === 'custom' && m4.bgColor === '#eef4fa' && m4.accent === 'custom' && m4.accentColor === '#22357a',
  JSON.stringify(m4)
);

/* 6. 脏数据：不达标颜色回落默认、非图片/超长图片丢弃 */
const longImg = 'data:image/jpeg;base64,' + 'A'.repeat(900000);
const wBad = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    theme: {
      users: {
        mama: {
          bg: 'custom',
          bgColor: '#111111',
          accent: 'custom',
          accentColor: '#ffee88',
          image: 'http://evil.example/x.png',
          updatedAt: '2026-12-13T12:00:00Z',
        },
      },
    },
  },
});
check('脏主题写入不报错', wBad.status === 200, String(wBad.status));
const s5 = await api('/api/state', { token: T1 });
const m5 = s5.json.theme.users.mama;
check(
  '不达标颜色回落默认、非 data 图片被丢弃（只剩时间戳墓碑）',
  m5 && m5.bg === undefined && m5.accent === undefined && m5.image === undefined && m5.updatedAt === '2026-12-13T12:00:00Z',
  JSON.stringify(m5)
);

await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    theme: { users: { mama: { bg: 'mint', image: longImg, updatedAt: '2026-12-13T12:30:00Z' } } },
  },
});
const s6 = await api('/api/state', { token: T1 });
check('超长背景图被丢弃（bg 仍保留）', s6.json.theme.users.mama && s6.json.theme.users.mama.bg === 'mint' && s6.json.theme.users.mama.image === undefined, JSON.stringify(Object.keys(s6.json.theme.users.mama || {})));

/* 7. 恢复默认：空墓碑压过旧主题；更新回来又能覆盖墓碑 */
await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    theme: { users: { baba: { updatedAt: '2026-12-14T13:00:00Z' } } },
  },
});
const s7 = await api('/api/state', { token: T2 });
const b7 = s7.json.theme.users.baba;
check(
  '恢复默认留墓碑（无内容、有时间戳）',
  b7 && b7.bg === undefined && b7.accent === undefined && b7.image === undefined && b7.updatedAt === '2026-12-14T13:00:00Z',
  JSON.stringify(b7)
);
await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    theme: { users: { baba: { bg: 'sky', updatedAt: '2026-12-11T12:00:00Z' } } },
  },
});
const s8 = await api('/api/state', { token: T2 });
check('旧主题不能复活墓碑', s8.json.theme.users.baba && s8.json.theme.users.baba.bg === undefined, JSON.stringify(s8.json.theme.users.baba));
await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    theme: { users: { baba: { bg: 'sky', updatedAt: '2026-12-15T14:00:00Z' } } },
  },
});
const s9 = await api('/api/state', { token: T2 });
check('更新的主题能覆盖墓碑', s9.json.theme.users.baba && s9.json.theme.users.baba.bg === 'sky', JSON.stringify(s9.json.theme.users.baba));

/* 8. 不传 theme / theme 非法：保留原值 */
await api('/api/state', {
  method: 'POST',
  token: T1,
  body: { profile: sampleProfile, events: [] },
});
const s10 = await api('/api/state', { token: T1 });
check('不传 theme 时保留已有主题', s10.json.theme.users.mama && s10.json.theme.users.mama.bg === 'mint', JSON.stringify(s10.json.theme.users.mama && s10.json.theme.users.mama.bg));
const wNon = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: { profile: sampleProfile, events: [], theme: 'oops' },
});
check('theme 传成非对象不报错', wNon.status === 200, String(wNon.status));

/* 9. 没有 updatedAt 的条目由服务端补时间戳 */
await api('/api/state', {
  method: 'POST',
  token: T2,
  body: { profile: sampleProfile, events: [], theme: { users: { baba: { bg: 'lilac' } } } },
});
const s11 = await api('/api/state', { token: T2 });
check(
  '没带 updatedAt 时服务端补时间戳并生效',
  s11.json.theme.users.baba && s11.json.theme.users.baba.bg === 'lilac' && typeof s11.json.theme.users.baba.updatedAt === 'string' && s11.json.theme.users.baba.updatedAt.length > 0,
  JSON.stringify(s11.json.theme.users.baba)
);

/* 10. replace 模式也走同一套主题合并 */
await api('/api/state?mode=replace', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    theme: { users: { mama: { accent: 'cocoa', updatedAt: '2026-12-16T15:00:00Z' } } },
  },
});
const s12 = await api('/api/state', { token: T1 });
check('replace 也合并主题', s12.json.theme.users.mama && s12.json.theme.users.mama.accent === 'cocoa', JSON.stringify(s12.json.theme.users.mama));

/* 11. 预设白名单 + 对比度冲突回落：非白名单预设丢弃 */
await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    theme: { users: { mama: { bg: 'neon', accent: 'super', updatedAt: '2026-12-17T16:00:00Z' } } },
  },
});
const s13 = await api('/api/state', { token: T1 });
check(
  '非白名单预设被丢弃（变成空墓碑）',
  s13.json.theme.users.mama && s13.json.theme.users.mama.bg === undefined && s13.json.theme.users.mama.accent === undefined,
  JSON.stringify(s13.json.theme.users.mama)
);

await browserlessDone();
async function browserlessDone() {
  if (srv) srv.kill();
  const passed = results.filter(function (r) {
    return r.ok;
  }).length;
  console.log('\n--- 主题同步接口验收：' + passed + '/' + results.length + ' ---');
  process.exit(passed === results.length ? 0 : 1);
}
