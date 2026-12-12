import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const page = await browser.newPage();
await page.setViewport({ width: 360, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('console: ' + m.text());
});

const routes = [
  ['home', '/'],
  ['log', '/log'],
  ['timeline', '/timeline'],
  ['knowledge', '/knowledge'],
  ['metrics', '/metrics'],
  ['story', '/story'],
  ['story-all', '/story/all'],
  ['story-detail', '/story/y3-redhood'],
  ['story-mine', '/story/mine'],
  // 有声绘本：没连服务端时走空态（读本机缓存也空），这里只验版面不崩
  ['story-picture', '/story/picture'],
  ['redflags', '/redflags'],
  ['sources', '/sources'],
  ['pick', '/pick'],
  ['me', '/me'],
  // 新增两页：睡眠（P0 缺口）与「带去医院」一周记录（P1 缺口）
  ['nb-sleep', '/nb/sleep'],
  ['report', '/report'],
];

const report = [];

for (const [name, route] of routes) {
  await page.goto('http://127.0.0.1:5199/#' + route, { waitUntil: 'networkidle2' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await page.waitForFunction(() => !document.body.innerText.includes('正在读取本机数据'), { timeout: 20000 });
  await new Promise((r) => setTimeout(r, 350));
  await page.screenshot({ path: OUT + name + '.png' });

  const m = await page.evaluate(() => {
    const vw = window.innerWidth;
    const wide = [];
    const all = document.querySelectorAll('body *');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > vw + 1 || r.left < -1)) {
        wide.push((el.className || el.tagName) + ' [' + Math.round(r.left) + ',' + Math.round(r.right) + ']');
      }
    }
    const tabs = Array.prototype.map.call(document.querySelectorAll('.tab'), (t) => t.textContent.trim());
    const smallTargets = [];
    const btns = document.querySelectorAll('button, a');
    for (let i = 0; i < btns.length; i++) {
      const r = btns[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.height < 32 && btns[i].className.indexOf('sec-action') < 0) {
        smallTargets.push((btns[i].textContent || btns[i].className).trim().slice(0, 20) + ' h=' + Math.round(r.height));
      }
    }
    return {
      vw: vw,
      docW: document.documentElement.scrollWidth,
      bodyH: document.body.scrollHeight,
      overflow: wide.slice(0, 8),
      tabs: tabs,
      smallTargets: smallTargets.slice(0, 8),
      text: document.body.innerText.slice(0, 90).replace(/\n/g, ' | '),
    };
  });
  report.push({ route: name, ...m });
}

console.log(JSON.stringify(report, null, 2));
console.log('errors:', errors.length ? errors.slice(0, 10) : 'none');

await browser.close();
