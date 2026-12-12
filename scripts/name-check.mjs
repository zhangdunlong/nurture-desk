#!/usr/bin/env node
/**
 * 八字取名（/name）验收：
 * 1) 已知排盘锚点（2000-01-01 = 己卯年 丙子月 戊午日 戊午时）
 * 2) 立春换年柱（04:01 乙巳 / 04:03 丙午）与交界提醒
 * 3) 晚子时流派开关、真太阳时开关
 * 4) 五行合计 = 8、候选名字随姓氏出现
 * 5) 双端无横向溢出、触控区达标、五行配色真正生效、无脚本错误
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';

const results = [];
const fails = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  if (!ok) fails.push(name + (detail ? ' → ' + detail : ''));
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const pageErrors = [];

async function newPage(vp) {
  const page = await browser.newPage();
  await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 1, isMobile: vp.mobile, hasTouch: vp.mobile });
  page.on('pageerror', function (e) {
    pageErrors.push(vp.label + ' | pageerror ' + e.message);
  });
  page.on('console', function (m) {
    if (m.type() !== 'error') return;
    const txt = m.text();
    if (txt.indexOf('api/state') >= 0 || txt.indexOf('Failed to load resource') >= 0) return;
    pageErrors.push(vp.label + ' | console ' + txt);
  });
  return page;
}

async function ready(page) {
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await page.waitForFunction(
    function () {
      return !document.body.innerText.includes('正在读取本机数据');
    },
    { timeout: 20000 }
  );
  await sleep(250);
}

function sleep(ms) {
  return new Promise(function (r) {
    setTimeout(r, ms);
  });
}

async function goto(page, hash) {
  await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle2' });
  await ready(page);
}

/** React 受控输入必须走原生 setter + input 事件，直接赋值不触发 onChange */
async function setVal(page, sel, val) {
  await page.$eval(
    sel,
    function (el, v) {
      const d = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      d.set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    val
  );
  await sleep(160);
}

async function pillars(page) {
  return page.$$eval('.nm-pillar', function (els) {
    return els.map(function (e) {
      return {
        k: (e.querySelector('.nm-pillar__k') || {}).textContent || '',
        g: (e.querySelector('.nm-pillar__g') || {}).textContent || '',
        z: (e.querySelector('.nm-pillar__z') || {}).textContent || '',
      };
    });
  });
}

function pText(list, k) {
  for (let i = 0; i < list.length; i++) {
    if (list[i].k === k) return list[i].g + list[i].z;
  }
  return '';
}

async function bodyText(page) {
  return page.evaluate(function () {
    return String(document.body.innerText || '');
  });
}

async function docWidth(page) {
  return page.evaluate(function () {
    return { vw: window.innerWidth, docW: document.documentElement.scrollWidth };
  });
}

/** 设定出生时间（会连带落 localStorage，所以每个场景都显式设全） */
async function setBirth(page, ymd, hhmm) {
  await setVal(page, 'input[type="date"]', ymd);
  await setVal(page, 'input[type="time"]', hhmm);
}

/* ================= 手机端 ================= */
const mob = await newPage({ width: 390, height: 844, mobile: true, label: 'mobile' });
await goto(mob, '/name');
await mob.evaluate(function () {
  try {
    window.localStorage.removeItem('nd_name_input');
  } catch (e) {
    /* 忽略 */
  }
});
await mob.reload({ waitUntil: 'networkidle2' });
await ready(mob);

const txt0 = await bodyText(mob);
check('页面可打开且有顶栏标题', txt0.indexOf('八字排盘') >= 0);
check('页面写明不判吉凶', txt0.indexOf('不预测命运、不判吉凶') >= 0);

const p0 = await pillars(mob);
check('四柱四列都渲染', p0.length === 4, '实际 ' + p0.length);

/* --- 预产期预演：没登记出生时间时，默认日期与提示 --- */
const demo = await mob.evaluate(function () {
  const banner = document.querySelector('[data-name-demo]');
  const dateEl = document.querySelector('input[type="date"]');
  const timeEl = document.querySelector('input[type="time"]');
  return {
    banner: banner ? String(banner.innerText).replace(/\s+/g, ' ') : '',
    date: dateEl ? dateEl.value : '',
    time: timeEl ? timeEl.value : '',
    txt: document.body.innerText,
  };
});
check('没出生记录时显示预演横幅', demo.banner.indexOf('按预产期预演，不是真实四柱') >= 0, demo.banner.slice(0, 40));
check('预演时刻固定为正午 12:00', demo.time === '12:00', demo.time);
check('预演默认日期是合法日期', /^\d{4}-\d{2}-\d{2}$/.test(demo.date), demo.date);
check('预演说明写明日柱时柱不是真实值', demo.txt.indexOf('日柱、时柱都与真实出生时间无关') >= 0);
check('口径与局限里讲清预演', demo.txt.indexOf('不能当作真实八字') >= 0);
/* 时刻是假设的，不能冒充锚点四柱：预演日的日柱不该恰好等于校验锚点的戊午 */
check('预演不冒充锚点四柱', !(demo.date === '2000-01-01' && pText(p0, '日柱') === '戊午'), demo.date);

/* 改一下日期就退出预演态，并能一键回到预产期 */
await setBirth(mob, '2000-01-03', '12:00');
const manual = await mob.evaluate(function () {
  return {
    banner: !!document.querySelector('[data-name-demo]'),
    back: !!document.querySelector('.nm-back-edd'),
  };
});
check('手动改日期后撤下预演横幅', !manual.banner);
check('手动改日期后给出回到预产期的入口', manual.back);
if (manual.back) {
  await mob.click('.nm-back-edd');
  await sleep(300);
  const back = await mob.evaluate(function () {
    return {
      banner: !!document.querySelector('[data-name-demo]'),
      date: document.querySelector('input[type="date"]').value,
    };
  });
  check('回到预产期后重新显示预演横幅', back.banner);
  check('回到预产期恢复默认日期', back.date === demo.date, back.date + ' / ' + demo.date);
}

/* --- 锚点：2000-01-01 12:00 --- */
await setBirth(mob, '2000-01-01', '12:00');
const pAnchor = await pillars(mob);
check('锚点 年柱 己卯', pText(pAnchor, '年柱') === '己卯', pText(pAnchor, '年柱'));
check('锚点 月柱 丙子', pText(pAnchor, '月柱') === '丙子', pText(pAnchor, '月柱'));
check('锚点 日柱 戊午', pText(pAnchor, '日柱') === '戊午', pText(pAnchor, '日柱'));
check('锚点 时柱 戊午', pText(pAnchor, '时柱') === '戊午', pText(pAnchor, '时柱'));
await mob.screenshot({ path: OUT + 'nm-mobile-anchor.png', fullPage: true });

/* --- 立春换年柱 --- */
await setBirth(mob, '2026-02-04', '04:01');
const pBefore = await pillars(mob);
check('立春前 1 分钟仍是乙巳年', pText(pBefore, '年柱') === '乙巳', pText(pBefore, '年柱'));
await setBirth(mob, '2026-02-04', '04:03');
const pAfter = await pillars(mob);
check('立春后 1 分钟换成丙午年', pText(pAfter, '年柱') === '丙午', pText(pAfter, '年柱'));
await setBirth(mob, '2026-02-04', '04:02');
const warnTxt = await bodyText(mob);
check('卡在交界给出核对提醒', warnTxt.indexOf('分钟') >= 0 && warnTxt.indexOf('立春') >= 0);
const warnCount = await mob.$$eval('.note--warn', function (e) {
  return e.length;
});
check('交界提醒用警示样式', warnCount === 1, '实际 ' + warnCount);

/* 开关一律按文字点，不按序号点。
   2026-12-09：取名页加了「男孩 / 女孩 / 不限」三个 chip（按男女取名的需求），
   .nm-switches .chip[0] 从「真太阳时」变成了「男孩」，按序号点的两个用例
   全部点错目标 —— 一个断言失效、一个直接抛「找不到经度输入」。 */
async function clickChip(page, reSrc) {
  await page.$$eval(
    '.nm-switches .chip',
    function (els, src) {
      const rx = new RegExp(src);
      const el = els.filter(function (n) {
        return rx.test(String(n.textContent || ''));
      })[0];
      if (el) el.click();
    },
    reSrc
  );
}

/* --- 晚子时流派开关 --- */
await setBirth(mob, '2026-03-10', '23:30');
const lateOn = pText(await pillars(mob), '日柱');
await clickChip(mob, '晚子时');
await sleep(220);
const lateOff = pText(await pillars(mob), '日柱');
check('晚子时开关能改变日柱', lateOn !== lateOff, lateOn + ' vs ' + lateOff);
const lateHourA = pText(await pillars(mob), '时柱');
check('晚子时时段柱为子时', lateHourA.slice(1) === '子', lateHourA);

/* --- 真太阳时开关 --- */
const lngBefore = await mob.$$eval('input[type="number"]', function (e) {
  return e.length;
});
check('默认不显示经度输入', lngBefore === 0, '实际 ' + lngBefore);
await clickChip(mob, '钟表|太阳时');
await sleep(220);
const lngAfter = await mob.$$eval('input[type="number"]', function (e) {
  return e.length;
});
check('勾选真太阳时后出现经度输入', lngAfter === 1, '实际 ' + lngAfter);
await setVal(mob, 'input[type="number"]', '87.6'); // 乌鲁木齐
await sleep(200);
const txUrumqi = await bodyText(mob);
check('乌鲁木齐经度偏移生效', txUrumqi.indexOf('已偏移') >= 0, '未见偏移提示');
await mob.screenshot({ path: OUT + 'nm-mobile-truesolar.png', fullPage: true });
// 关掉，恢复基准场景
await clickChip(mob, '钟表|太阳时');
await clickChip(mob, '晚子时');
await sleep(200);

/* --- 五行合计 --- */
await setBirth(mob, '2022-06-08', '09:20');
const wxVals = await mob.$$eval('.nm-wx-val', function (els) {
  return els.map(function (e) {
    return Number(e.textContent);
  });
});
const wxSum = wxVals.reduce(function (a, b) {
  return a + b;
}, 0);
check('五行条五条齐全', wxVals.length === 5, '实际 ' + wxVals.length);
check('五行合计 = 8', Math.abs(wxSum - 8) < 0.001, '实际 ' + wxSum.toFixed(2));

/* --- 五行配色真的生效（不是全灰） --- */
const wxColor = await mob.$$eval('.nm-wx-dot', function (els) {
  return els.map(function (e) {
    const cs = window.getComputedStyle(e);
    return cs.color + '|' + cs.backgroundColor;
  });
});
const distinct = {};
wxColor.forEach(function (c) {
  distinct[c] = 1;
});
check('五行色板区分五行', Object.keys(distinct).length >= 5, '仅 ' + Object.keys(distinct).length + ' 种');

/* --- 候选名字 --- */
await setVal(mob, 'input[type="text"]', '张');
const names = await mob.$$eval('.nm-name', function (els) {
  return els.map(function (e) {
    return (e.querySelector('.nm-name__full') || {}).textContent || '';
  });
});
check('填姓氏后给出候选名字', names.length >= 4, '实际 ' + names.length);
check('候选名字都带姓氏', names.every(function (n) {
  return n.charAt(0) === '张';
}), names.join('/'));
const nameFirst = names[0] || '';
check('候选名字是两三字', nameFirst.length >= 2 && nameFirst.length <= 3, nameFirst);
const firstChars = {};
names.forEach(function (n) {
  firstChars[n.charAt(1)] = 1;
});
check('候选名字首字不重复（有比较价值）', Object.keys(firstChars).length === names.length, names.join('/'));
const nameCount = await mob.$$eval('.nm-name', function (e) {
  return e.length;
});
check('候选名字数量封顶 6 条', nameCount <= 6, '实际 ' + nameCount);
await mob.screenshot({ path: OUT + 'nm-mobile-names.png', fullPage: true });

/* --- 候选字分组 --- */
const charGroups = await mob.$$eval('.nm-char-group', function (e) {
  return e.length;
});
check('按需补的五行分组列出常用字', charGroups >= 2, '实际 ' + charGroups);

/* --- 触控与布局 --- */
const chipH = await mob.$$eval('.nm-switches .chip', function (els) {
  return els.map(function (e) {
    return Math.round(e.getBoundingClientRect().height);
  });
});
check('开关触控区 ≥ 30px', chipH.every(function (h) {
  return h >= 30;
}), chipH.join(','));

const pillarBox = await mob.$$eval('.nm-pillar', function (els) {
  return els.map(function (e) {
    const r = e.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
});
check('四柱等宽', pillarBox.every(function (b) {
  return Math.abs(b.w - pillarBox[0].w) <= 1;
}), JSON.stringify(pillarBox));

const wMob = await docWidth(mob);
check('手机端无横向溢出', wMob.docW <= wMob.vw + 1, wMob.docW + ' > ' + wMob.vw);

/* --- 入口：侧栏隐藏时首页要在 --- */
await goto(mob, '/');
const homeTxt = await bodyText(mob);
check('首页有取名声明的入口', homeTxt.indexOf('八字取名') >= 0);

/* ================= 桌面端 ================= */
const pc = await newPage({ width: 1440, height: 900, mobile: false, label: 'desktop' });
await goto(pc, '/name');
const sideOn = await pc.$$eval('.sidebar__item', function (els) {
  const hit = els.filter(function (e) {
    return (e.textContent || '').indexOf('八字取名') >= 0;
  });
  return hit.length ? hit[0].className : '';
});
check('桌面侧栏有取名分组入口并高亮', sideOn.indexOf('sidebar__item--on') >= 0, sideOn);
const wPc = await docWidth(pc);
check('桌面端无横向溢出', wPc.docW <= wPc.vw + 1, wPc.docW + ' > ' + wPc.vw);
await pc.screenshot({ path: OUT + 'nm-desktop.png', fullPage: true });

check('无脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

await browser.close();

console.log('');
for (let i = 0; i < results.length; i++) {
  console.log((results[i].ok ? 'PASS ' : 'FAIL ') + results[i].name + (results[i].detail ? '  [' + results[i].detail + ']' : ''));
}
console.log('\n' + (results.length - fails.length) + '/' + results.length + ' 通过');
if (fails.length) {
  console.log('失败项：\n- ' + fails.join('\n- '));
  process.exit(1);
}
