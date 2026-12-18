/**
 * 界面布局接口验收（对 deploy/server.py 直接发请求）。
 * 用法：node scripts/layout-api-check.mjs [base]
 * 不带 base 时自己起一个临时实例（全新 data 目录，跑完就扔）。
 *
 * 验的是「家庭布局 + 每用户覆盖」的合并规则与越权边界：
 *  - 只认白名单里的入口 id（底栏 / 红线保护项不可写）
 *  - visible 只收 bool，order 收数值并夹到 0..9999
 *  - 家庭布局只有发起人能写，成员推的 family 一律忽略
 *  - 用户条目只能写自己的，写别人 / 更旧时间戳都被忽略
 *  - 老 state.json 没有 ui 字段时读取兼容；老客户端不传 ui 时保留原值
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF_RUN = !process.argv[2];
const PORT = '8807';
const BASE = process.argv[2] || 'http://127.0.0.1:' + PORT + '/';

let srv = null;
if (SELF_RUN) {
  const DATA = path.join(ROOT, '.tmp', 'layout-check-' + Date.now());
  mkdirSync(DATA, { recursive: true });
  // 老版本 state.json：没有 ui 字段，读的时候必须兼容
  writeFileSync(
    path.join(DATA, 'state.json'),
    JSON.stringify({
      format: 'nurture-desk-state',
      schemaVersion: 1,
      profile: null,
      events: [],
      updatedAt: '',
    }),
    'utf8',
  );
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
  deviceName: 'layout-check',
};

// ---- 1. 两个账号：发起人 mama + 成员 baba ----
const reg = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'mama', password: 'Layout#2026x', displayName: '妈妈', device: 'phone' },
});
check('注册发起人', reg.status === 200 && reg.json.user.role === 'owner', JSON.stringify(reg.json));
const T1 = reg.json.token;
const code = reg.json.household.code;
const rcs = (await api('/api/regcodes', { token: T1 })).json.codes || [];
const RC = rcs.filter((c) => !c.used)[0].code;
const reg2 = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'baba', password: 'Layout#2026x', displayName: '爸爸', invite: code, regCode: RC, device: 'pad' },
});
check('注册成员', reg2.status === 200 && reg2.json.user.role === 'member', JSON.stringify(reg2.json));
const T2 = reg2.json.token;

// ---- 2. 老 state.json 没有 ui：GET 也要补出空布局 ----
const s0 = await api('/api/state', { token: T1 });
check('老数据读取兼容：自动补空 ui', s0.status === 200 && s0.json.ui && typeof s0.json.ui === 'object', JSON.stringify(s0.json && s0.json.ui));
check(
  '空布局是 family + users 两段',
  s0.json.ui &&
    s0.json.ui.family &&
    Object.keys(s0.json.ui.family.overrides || {}).length === 0 &&
    Object.keys(s0.json.ui.users || {}).length === 0,
  JSON.stringify(s0.json.ui),
);

// ---- 3. 发起人写入家庭布局 + 自己的覆盖 + 各种越权/脏数据 ----
const w1 = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: {
        overrides: {
          nb: { visible: false, order: 12 },
          story: { visible: true, order: 3 },
          home: { visible: false }, // 底栏：不可写
          'birth-know': { visible: false }, // 保护项：不可写
          'no-such-id': { visible: false }, // 未知：丢弃
          meal: { visible: 'no', order: 'x' }, // 类型不对：整项丢弃
          pick: { visible: true, order: -5 }, // 负数夹到 0
          growth: { visible: true, order: 99999 }, // 过大夹到 9999
          name: { visible: true, order: 1.6 }, // 取整
        },
        updatedAt: '2026-12-17T10:00:00Z',
        by: '伪造的人',
      },
      users: {
        mama: { role: 'mom', overrides: { birth: { visible: true, order: 1 } }, updatedAt: '2026-12-17T10:00:00Z' },
        baba: { role: 'nanny', overrides: { nb: { visible: false } }, updatedAt: '2026-12-17T10:00:00Z' },
      },
    },
  },
});
check('发起人可写 state + ui', w1.status === 200 && w1.json.ok === true, JSON.stringify(w1.json));

const s1 = await api('/api/state', { token: T1 });
const ui1 = s1.json.ui || {};
const fam1 = (ui1.family && ui1.family.overrides) || {};
check('家庭布局白名单：保留 nb/story', fam1.nb && fam1.nb.visible === false && fam1.story && fam1.story.order === 3, JSON.stringify(fam1));
check('家庭布局白名单：丢弃底栏 home', !('home' in fam1), JSON.stringify(Object.keys(fam1)));
check('家庭布局白名单：丢弃保护项 birth-know', !('birth-know' in fam1), JSON.stringify(Object.keys(fam1)));
check('家庭布局白名单：丢弃未知 id', !('no-such-id' in fam1), JSON.stringify(Object.keys(fam1)));
check('家庭布局白名单：类型不对整项丢弃', !('meal' in fam1), JSON.stringify(Object.keys(fam1)));
check('家庭布局 order 夹到 0..9999', fam1.pick && fam1.pick.order === 0 && fam1.growth && fam1.growth.order === 9999, JSON.stringify([fam1.pick, fam1.growth]));
check('家庭布局 order 取整', fam1.name && fam1.name.order === 2, JSON.stringify(fam1.name));
check('家庭布局 by 记真实发起人', ui1.family && ui1.family.by === 'mama', JSON.stringify(ui1.family && ui1.family.by));
check('自己的用户条目被保存', ui1.users && ui1.users.mama && ui1.users.mama.role === 'mom', JSON.stringify(ui1.users && ui1.users.mama));
check('发起人不能顺手写别人的用户条目', !(ui1.users && ui1.users.baba), JSON.stringify(ui1.users && Object.keys(ui1.users)));

// ---- 5. 成员试图改家庭布局：必须被忽略，自己的条目可写 ----
const w2 = await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: {
        overrides: { nb: { visible: true }, story: { visible: false } },
        updatedAt: '2026-12-17T11:00:00Z',
      },
      users: {
        baba: { role: 'partner', overrides: { 'nb-feed': { visible: false } }, updatedAt: '2026-12-17T11:00:00Z' },
        mama: { role: 'nanny', overrides: {}, updatedAt: '2026-12-17T11:00:00Z' },
      },
    },
  },
});
check('成员可写 state', w2.status === 200 && w2.json.ok === true, JSON.stringify(w2.json));
const s2 = await api('/api/state', { token: T1 });
const fam2 = (s2.json.ui.family && s2.json.ui.family.overrides) || {};
check('成员不能改家庭布局', fam2.nb && fam2.nb.visible === false && fam2.story && fam2.story.visible === true, JSON.stringify(fam2));
check('成员的自己条目被保存', s2.json.ui.users.baba && s2.json.ui.users.baba.role === 'partner', JSON.stringify(s2.json.ui.users.baba));
check('成员不能改发起人的条目', s2.json.ui.users.mama && s2.json.ui.users.mama.role === 'mom', JSON.stringify(s2.json.ui.users.mama));

// ---- 6. 时间戳取新：旧的家庭布局不覆盖新的，新的才覆盖 ----
await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: { overrides: { nb: { visible: true } }, updatedAt: '2026-12-16T09:00:00Z' },
      users: {},
    },
  },
});
const s3 = await api('/api/state', { token: T1 });
check(
  '旧的家庭布局不覆盖新的',
  s3.json.ui.family.overrides.nb && s3.json.ui.family.overrides.nb.visible === false,
  JSON.stringify(s3.json.ui.family.overrides.nb),
);

await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: { overrides: { nb: { visible: true, order: 5 } }, updatedAt: '2026-12-17T12:00:00Z' },
      users: {},
    },
  },
});
const s4 = await api('/api/state', { token: T1 });
check(
  '新的家庭布局才覆盖',
  s4.json.ui.family.overrides.nb && s4.json.ui.family.overrides.nb.visible === true && s4.json.ui.family.overrides.nb.order === 5,
  JSON.stringify(s4.json.ui.family.overrides.nb),
);
check('覆盖后 by 更新', s4.json.ui.family.by === 'mama', JSON.stringify(s4.json.ui.family.by));

// ---- 7. 成员的旧用户条目不能覆盖自己的新条目 ----
await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      users: { baba: { role: 'nanny', overrides: {}, updatedAt: '2026-12-16T09:00:00Z' } },
    },
  },
});
const s5 = await api('/api/state', { token: T2 });
check(
  '旧用户条目不覆盖新条目',
  s5.json.ui.users.baba && s5.json.ui.users.baba.role === 'partner',
  JSON.stringify(s5.json.ui.users.baba),
);

// ---- 8. 老客户端不传 ui：现有布局保留 ----
await api('/api/state', {
  method: 'POST',
  token: T1,
  body: { profile: sampleProfile, events: [] },
});
const s6 = await api('/api/state', { token: T1 });
check(
  '不传 ui 时保留现有布局',
  s6.json.ui.family.overrides.nb && s6.json.ui.users.baba && s6.json.ui.users.baba.role === 'partner',
  JSON.stringify({ fam: s6.json.ui.family.overrides.nb, baba: s6.json.ui.users.baba && s6.json.ui.users.baba.role }),
);

// ---- 9. ui 传成非对象：不崩、保留原值 ----
const wBad = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: { profile: sampleProfile, events: [], ui: 'not-an-object' },
});
check('ui 传成非对象不报错', wBad.status === 200, String(wBad.status));
const s7 = await api('/api/state', { token: T1 });
check('ui 传成非对象时保留原布局', s7.json.ui.family.overrides.nb && s7.json.ui.family.overrides.nb.order === 5, JSON.stringify(s7.json.ui.family.overrides.nb));

// ---- 10. 非法角色回落为空串 ----
const wRole = await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      users: {
        baba: { role: 'superadmin', overrides: { nb: { visible: true } }, updatedAt: '2026-12-17T13:00:00Z' },
      },
    },
  },
});
check('非法角色写入不报错', wRole.status === 200, String(wRole.status));
const s8 = await api('/api/state', { token: T2 });
check(
  '非法角色回落为空串',
  s8.json.ui.users.baba && s8.json.ui.users.baba.role === '' && s8.json.ui.users.baba.overrides.nb.visible === true,
  JSON.stringify(s8.json.ui.users.baba),
);

// ---- 11. 全量替换（replace）也走同一套 ui 合并 ----
const wRep = await api('/api/state?mode=replace', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: { overrides: { story: { visible: false } }, updatedAt: '2026-12-17T14:00:00Z' },
      users: { mama: { role: 'general', overrides: {}, updatedAt: '2026-12-17T14:00:00Z' } },
    },
  },
});
check('发起人可全量替换', wRep.status === 200 && wRep.json.ok === true, JSON.stringify(wRep.json));
const s9 = await api('/api/state', { token: T1 });
check(
  'replace 也更新家庭布局',
  s9.json.ui.family.overrides.story && s9.json.ui.family.overrides.story.visible === false,
  JSON.stringify(s9.json.ui.family.overrides.story),
);
check('replace 不会冲掉别人的用户条目', s9.json.ui.users.baba && s9.json.ui.users.baba.role === '', JSON.stringify(s9.json.ui.users.baba));

// ---- 11b. 大分类（分组）顺序：白名单清洗 + 家庭仅发起人可写 + 用户各自按时间取新 ----
const wGroups = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: {
        overrides: { story: { visible: false } },
        groups: ['nb', 'extra', 'nb', 'work', 'bogus', 7, 'meal'],
        updatedAt: '2026-12-17T15:00:00Z',
      },
      users: {
        mama: {
          role: 'general',
          overrides: {},
          groups: ['story', 'birth', 'nb'],
          updatedAt: '2026-12-17T15:00:00Z',
        },
      },
    },
  },
});
check('发起人写入分组顺序', wGroups.status === 200 && wGroups.json.ok === true, JSON.stringify(wGroups.json));
const sG1 = await api('/api/state', { token: T1 });
check(
  '分组顺序清洗：去重保序、丢弃 work/未知/非字符串',
  JSON.stringify(sG1.json.ui.family.groups) === JSON.stringify(['nb', 'extra', 'meal']),
  JSON.stringify(sG1.json.ui.family.groups),
);
check(
  '分组顺序与显隐覆盖并存（不互相冲掉）',
  sG1.json.ui.family.overrides.story && sG1.json.ui.family.overrides.story.visible === false,
  JSON.stringify(sG1.json.ui.family.overrides && sG1.json.ui.family.overrides.story),
);
check(
  '用户自己的分组顺序被保存',
  JSON.stringify(sG1.json.ui.users.mama.groups) === JSON.stringify(['story', 'birth', 'nb']),
  JSON.stringify(sG1.json.ui.users.mama && sG1.json.ui.users.mama.groups),
);
await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: { overrides: {}, groups: ['coop'], updatedAt: '2026-12-17T16:00:00Z' },
      users: {
        baba: { role: 'partner', overrides: {}, groups: ['coop', 'name'], updatedAt: '2026-12-17T16:00:00Z' },
        mama: { role: 'nanny', overrides: {}, groups: ['pick'], updatedAt: '2026-12-17T16:00:00Z' },
      },
    },
  },
});
const sG2 = await api('/api/state', { token: T2 });
check(
  '成员不能改家庭分组顺序',
  JSON.stringify(sG2.json.ui.family.groups) === JSON.stringify(['nb', 'extra', 'meal']),
  JSON.stringify(sG2.json.ui.family.groups),
);
check(
  '成员自己的分组顺序被保存',
  JSON.stringify(sG2.json.ui.users.baba.groups) === JSON.stringify(['coop', 'name']),
  JSON.stringify(sG2.json.ui.users.baba && sG2.json.ui.users.baba.groups),
);
check(
  '成员不能改发起人的分组顺序',
  JSON.stringify(sG2.json.ui.users.mama.groups) === JSON.stringify(['story', 'birth', 'nb']),
  JSON.stringify(sG2.json.ui.users.mama && sG2.json.ui.users.mama.groups),
);
await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      users: {
        baba: { role: 'partner', overrides: {}, groups: ['name'], updatedAt: '2026-12-17T15:30:00Z' },
      },
    },
  },
});
const sG3 = await api('/api/state', { token: T2 });
check(
  '旧时间戳的分组顺序不覆盖新值',
  JSON.stringify(sG3.json.ui.users.baba.groups) === JSON.stringify(['coop', 'name']),
  JSON.stringify(sG3.json.ui.users.baba && sG3.json.ui.users.baba.groups),
);
const wGroupsBad = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: { overrides: {}, groups: 'not-a-list', updatedAt: '2026-12-17T14:30:00Z' },
    },
  },
});
check('分组顺序传非数组不报错', wGroupsBad.status === 200, String(wGroupsBad.status));
const sG4 = await api('/api/state', { token: T1 });
check(
  '分组顺序传非数组且时间更旧：不影响现有组序与显隐覆盖',
  JSON.stringify(sG4.json.ui.family.groups) === JSON.stringify(['nb', 'extra', 'meal']) &&
    sG4.json.ui.family.overrides.story &&
    sG4.json.ui.family.overrides.story.visible === false,
  JSON.stringify({ g: sG4.json.ui.family && sG4.json.ui.family.groups, o: sG4.json.ui.family && sG4.json.ui.family.overrides }),
);

// ---- 11c. 底部导航槽位：白名单清洗 + 截断 + 最低约束 + 家庭仅发起人可写 + 用户各自按时间取新 ----
const wNav = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: {
        overrides: { story: { visible: false } },
        nav: ['home', 'func', 'log', 'me', 'knowledge', 'story', 'home', 'bogus'],
        updatedAt: '2026-12-17T17:00:00Z',
      },
      users: {
        mama: { role: 'general', overrides: {}, nav: ['func', 'me'], updatedAt: '2026-12-17T17:00:00Z' },
      },
    },
  },
});
check('发起人写入底部导航槽位', wNav.status === 200 && wNav.json.ok === true, JSON.stringify(wNav.json));
const sN1 = await api('/api/state', { token: T1 });
check(
  '底栏槽位清洗：去重保序、未知丢弃、截到 5 个',
  JSON.stringify(sN1.json.ui.family.nav) === JSON.stringify(['home', 'func', 'log', 'me', 'knowledge']),
  JSON.stringify(sN1.json.ui.family.nav),
);
check(
  '底栏槽位与显隐覆盖并存（不互相冲掉）',
  sN1.json.ui.family.overrides.story && sN1.json.ui.family.overrides.story.visible === false,
  JSON.stringify(sN1.json.ui.family.overrides && sN1.json.ui.family.overrides.story),
);
check(
  '用户自己的底栏槽位被保存（2 格即可）',
  JSON.stringify(sN1.json.ui.users.mama.nav) === JSON.stringify(['func', 'me']),
  JSON.stringify(sN1.json.ui.users.mama && sN1.json.ui.users.mama.nav),
);
await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: { overrides: {}, nav: ['func', 'me'], updatedAt: '2026-12-17T16:00:00Z' },
    },
  },
});
const sN1b = await api('/api/state', { token: T1 });
check(
  '旧时间戳的底栏槽位不覆盖新值',
  JSON.stringify(sN1b.json.ui.family.nav) === JSON.stringify(['home', 'func', 'log', 'me', 'knowledge']),
  JSON.stringify(sN1b.json.ui.family.nav),
);
await api('/api/state', {
  method: 'POST',
  token: T2,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: { overrides: {}, nav: ['story', 'pick', 'me'], updatedAt: '2026-12-17T18:00:00Z' },
      users: {
        baba: { role: 'partner', overrides: {}, nav: ['home', 'func', 'nb', 'meal'], updatedAt: '2026-12-17T18:00:00Z' },
        mama: { role: 'nanny', overrides: {}, nav: ['func', 'meal', 'me'], updatedAt: '2026-12-17T18:00:00Z' },
      },
    },
  },
});
const sN2 = await api('/api/state', { token: T2 });
check(
  '成员不能改家庭底栏槽位',
  JSON.stringify(sN2.json.ui.family.nav) === JSON.stringify(['home', 'func', 'log', 'me', 'knowledge']),
  JSON.stringify(sN2.json.ui.family.nav),
);
check(
  '成员自己的底栏槽位被保存',
  JSON.stringify(sN2.json.ui.users.baba.nav) === JSON.stringify(['home', 'func', 'nb', 'meal']),
  JSON.stringify(sN2.json.ui.users.baba && sN2.json.ui.users.baba.nav),
);
check(
  '成员不能改发起人的底栏槽位',
  JSON.stringify(sN2.json.ui.users.mama.nav) === JSON.stringify(['func', 'me']),
  JSON.stringify(sN2.json.ui.users.mama && sN2.json.ui.users.mama.nav),
);
const wNavBad = await api('/api/state', {
  method: 'POST',
  token: T1,
  body: {
    profile: sampleProfile,
    events: [],
    ui: {
      family: { overrides: { story: { visible: false } }, nav: ['home', 'timeline'], updatedAt: '2026-12-17T19:00:00Z' },
    },
  },
});
check('没有设置入口的底栏写入不报错', wNavBad.status === 200, String(wNavBad.status));
const sN3 = await api('/api/state', { token: T1 });
check(
  '缺少功能/我的入口时丢弃底栏（不改已有覆盖）',
  !sN3.json.ui.family.nav && sN3.json.ui.family.overrides.story && sN3.json.ui.family.overrides.story.visible === false,
  JSON.stringify({ nav: sN3.json.ui.family && sN3.json.ui.family.nav, o: sN3.json.ui.family && sN3.json.ui.family.overrides }),
);

// ---- 12. 成员不能整库替换 ----
const wRep2 = await api('/api/state?mode=replace', {
  method: 'POST',
  token: T2,
  body: { profile: sampleProfile, events: [] },
});
check('成员不能整库替换（403）', wRep2.status === 403, String(wRep2.status));

// ---- 13. 未登录读写仍被拒 ----
check('未登录读 state 401', (await api('/api/state')).status === 401);
check(
  '未登录写 state 401',
  (await api('/api/state', { method: 'POST', body: { events: [], ui: {} } })).status === 401,
);

const passed = results.filter((r) => r.ok).length;
for (const r of results) if (!r.ok) console.log('[fail] ' + r.name + (r.detail ? ' → ' + r.detail : ''));
console.log('\n' + passed + '/' + results.length + ' 通过');
if (srv) srv.kill();
if (fails.length) process.exit(1);
console.log('界面布局接口验收通过');
process.exit(0);
