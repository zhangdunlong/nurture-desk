#!/usr/bin/env node
/**
 * 双码体系验收（对着真实 deploy/server.py 跑）：
 *
 *   注册邀请码 = 8 位、服务端发放、可设名额 → 管「这张码还能让几个人开号」
 *   家庭邀请码 = 6 位、发起人持有、可换   → 管「加入哪一个家」
 *
 * 要覆盖的是「两种码被填反」这种最容易发生的真实错误，而不是只测 happy path。
 *
 * 用法：node scripts/regcode-check.mjs http://127.0.0.1:8807
 */
const BASE = process.argv[2] || 'http://127.0.0.1:8807';

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('  ✓ ' + name);
  } else {
    fail++;
    console.log('  ✗ ' + name + (detail ? '  → ' + String(detail).slice(0, 200) : ''));
  }
}

async function api(path, opt) {
  const o = opt || {};
  const headers = { 'Content-Type': 'application/json' };
  if (o.token) headers.Authorization = 'Bearer ' + o.token;
  const resp = await fetch(BASE + path, {
    method: o.method || 'GET',
    headers: headers,
    body: o.body ? JSON.stringify(o.body) : undefined,
    cache: 'no-store',
  });
  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  return { status: resp.status, data: data || {} };
}

function reg(username, password, regCode, invite) {
  return api('/api/auth/register', {
    method: 'POST',
    body: { username: username, password: password, displayName: username, regCode: regCode, invite: invite, device: 'check' },
  });
}

const isCode8 = (s) => typeof s === 'string' && /^[A-Z0-9]{8}$/.test(s);

console.log('== 首次建档：发起人免码 ==');
const st0 = await api('/api/auth/status');
check('全新服务端 hasUsers=false', st0.data.hasUsers === false, JSON.stringify(st0.data));

const r1 = await reg('baba', 'abc123456', '', '');
check('第一个账号免双码即可注册', r1.status === 200 && r1.data.ok, JSON.stringify(r1.data));
const owner = r1.data.token;
const hhCode = (r1.data.household || {}).code;
check('家庭邀请码是 6 位', /^[A-Z0-9]{6}$/.test(hhCode || ''), hhCode);
check('发起人是 owner', (r1.data.user || {}).role === 'owner', JSON.stringify(r1.data.user));

console.log('== 注册邀请码清单 ==');
const list1 = await api('/api/regcodes', { token: owner });
check('发起人能拉注册码清单', list1.status === 200 && list1.data.ok, JSON.stringify(list1.data.error));
const codes = list1.data.codes || [];
check('发起人建号时自动带 2 个注册码', codes.length === 2, 'count=' + codes.length);
check('注册码都是 8 位', codes.every((c) => isCode8(c.code)), codes.map((c) => c.code).join(','));
check('注册码与家庭邀请码不是同一码', codes.every((c) => c.code !== hhCode), hhCode);
check('新注册码初始状态为未使用', codes.every((c) => !c.used), JSON.stringify(codes));

const noTok = await api('/api/regcodes');
check('未登录拉注册码 → 401', noTok.status === 401, 'status=' + noTok.status);

const good = codes[0].code;

console.log('== 第二个人：两个码都要对 ==');
const noReg = await reg('mama', 'abc123456', '', hhCode);
check('只填家庭邀请码 → 被拒', noReg.status === 403, 'status=' + noReg.status);
check('提示指向「注册邀请码」', String(noReg.data.error || '').indexOf('注册邀请码') >= 0, noReg.data.error);

const swapped = await reg('mama', 'abc123456', hhCode, hhCode);
check('把家庭邀请码填进注册码框 → 被拒且说明原因',
  swapped.status === 403 && String(swapped.data.error || '').indexOf('这是家庭邀请码') >= 0, swapped.data.error);

const wrongFamily = await reg('mama', 'abc123456', good, 'ZZZZZZ');
check('注册码对、家庭码错 → 被拒', wrongFamily.status === 403, 'status=' + wrongFamily.status);
check('提示指向「家庭邀请码不正确」', String(wrongFamily.data.error || '').indexOf('家庭邀请码不正确') >= 0, wrongFamily.data.error);

const swapped2 = await reg('mama', 'abc123456', good, good);
check('把注册码填进家庭码框 → 被拒且说明原因',
  swapped2.status === 403 && String(swapped2.data.error || '').indexOf('这是注册邀请码') >= 0, swapped2.data.error);

const r2 = await reg('mama', 'abc123456', good, hhCode);
check('两个码都对 → 注册成功', r2.status === 200 && r2.data.ok, JSON.stringify(r2.data));
check('第二个账号是 member', (r2.data.user || {}).role === 'member', JSON.stringify(r2.data.user));
check('加入的是同一个家（邀请码不变）', (r2.data.household || {}).code === hhCode, hhCode);
const member = r2.data.token;

console.log('== 名额：默认 1 人，用满即作废 ==');
const reuse = await reg('nainai', 'abc123456', good, hhCode);
check('一张 1 人码用满后再注册 → 被拒', reuse.status === 403, 'status=' + reuse.status);
check('提示说的是「名额已经用完」', String(reuse.data.error || '').indexOf('名额') >= 0, reuse.data.error);

console.log('== 权限：成员看不到也发不了 ==');
const memberList = await api('/api/regcodes', { token: member });
check('成员拉注册码清单 → 403', memberList.status === 403, 'status=' + memberList.status);
const memberNew = await api('/api/regcodes/new', { method: 'POST', token: member });
check('成员生成注册码 → 403', memberNew.status === 403, 'status=' + memberNew.status);

console.log('== 发起人续发 ==');
const made = await api('/api/regcodes/new', { method: 'POST', token: owner });
check('发起人能生成新注册码', made.status === 200 && isCode8(made.data.code), JSON.stringify(made.data));

const r3 = await reg('nainai', 'abc123456', made.data.code, hhCode);
check('新码可以正常注册第三个人', r3.status === 200 && r3.data.ok, JSON.stringify(r3.data));

const list2 = await api('/api/regcodes', { token: owner });
const after = list2.data.codes || [];
const usedNow = after.filter((c) => c.used);
check('清单里能看出哪些已用', usedNow.length === 2, JSON.stringify(after.map((c) => c.code + ':' + c.used)));
check('已用的码记录了使用者', usedNow.every((c) => Boolean(c.usedBy) && Boolean(c.usedAt)), JSON.stringify(usedNow));

console.log('== 名额：一张码请多人 ==');
const multi = await api('/api/regcodes/new', { method: 'POST', token: owner, body: { kind: 'family', maxUses: 3 } });
check('发起人能发「3 人份」的码', multi.status === 200 && multi.data.maxUses === 3, JSON.stringify(multi.data));
const c3 = multi.data.code;

const u1 = await reg('uncle1', 'abc123456', c3, hhCode);
const u2 = await reg('uncle2', 'abc123456', c3, hhCode);
const u3 = await reg('uncle3', 'abc123456', c3, hhCode);
check('同一张 3 人码能连进三个人', [u1, u2, u3].every((r) => r.status === 200 && r.data.ok),
  [u1.status, u2.status, u3.status].join(','));

const u4 = await reg('uncle4', 'abc123456', c3, hhCode);
check('第 4 个人被拦（名额 3 用满）', u4.status === 403, 'status=' + u4.status);
check('拦住时说明还剩几个名额已用', String(u4.data.error || '').indexOf('名额已经用完') >= 0, u4.data.error);

const l3 = await api('/api/regcodes', { token: owner });
const rec3 = (l3.data.codes || []).filter((c) => c.code === c3)[0] || {};
check('清单：名额 3 / 已用 3 / 剩 0', rec3.maxUses === 3 && rec3.usedCount === 3 && rec3.remaining === 0, JSON.stringify(rec3));
check('清单：三个人都记着', (rec3.usedNames || []).length === 3, JSON.stringify(rec3.usedNames));
check('用满的码仍在清单里（能查是谁用的）', rec3.used === true, JSON.stringify(rec3));

const shrink = await api('/api/regcodes/set', { method: 'POST', token: owner, body: { code: c3, maxUses: 2 } });
check('名额不许改到比已用人数小 → 400', shrink.status === 400, 'status=' + shrink.status + ' ' + JSON.stringify(shrink.data));
const grow = await api('/api/regcodes/set', { method: 'POST', token: owner, body: { code: c3, maxUses: 5 } });
check('补名额到 5 人 → 成功且剩 2 格', grow.status === 200 && grow.data.remaining === 2, JSON.stringify(grow.data));

const u5 = await reg('uncle5', 'abc123456', c3, hhCode);
check('补完名额后第 5 个人能进', u5.status === 200 && u5.data.ok, JSON.stringify(u5.data));

const mset = await api('/api/regcodes/set', { method: 'POST', token: member, body: { code: c3, maxUses: 9 } });
check('成员改别人发的码 → 403', mset.status === 403, 'status=' + mset.status);
const over = await api('/api/regcodes/new', { method: 'POST', token: owner, body: { kind: 'family', maxUses: 99 } });
check('名额超过 10 → 400', over.status === 400, 'status=' + over.status);
const zero = await api('/api/regcodes/new', { method: 'POST', token: owner, body: { kind: 'family', maxUses: 0 } });
check('名额填 0 → 400（不能被默认成 1）', zero.status === 400, 'status=' + zero.status);

console.log('== 家庭邀请码与注册码互不影响 ==');
const preRotate = await api('/api/regcodes', { token: owner });
const preRotateLen = (preRotate.data.codes || []).length;
const rot = await api('/api/household/rotate', { method: 'POST', token: owner });
check('发起人能换家庭邀请码', rot.status === 200 && /^[A-Z0-9]{6}$/.test(rot.data.code || ''), JSON.stringify(rot.data));
const stillGood = await api('/api/regcodes', { token: owner });
check('换家庭码不影响注册码清单', (stillGood.data.codes || []).length === preRotateLen,
  preRotateLen + ' → ' + (stillGood.data.codes || []).length);
const r4 = await reg('yeye', 'abc123456', made.data.code, rot.data.code);
check('旧注册码已用、新家庭码生效 → 该码仍被拒（次数优先）', r4.status === 403, 'status=' + r4.status);

console.log('');
console.log(pass + '/' + (pass + fail) + ' 通过');
if (fail) process.exit(1);
