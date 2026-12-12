/**
 * 验收脚本共用的「过闸门」助手。
 *
 * 产品口径变了：代码里不再预置任何预产期，浏览器第一次打开必须先建档（/setup 门禁）；
 * 静态预览没有后端时会先落在登录页，可以点「先在本机使用」降级。
 * 老的验收脚本只等 .app，会在门禁上一直等不到，所以统一在这里把门禁走完。
 */

const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};

function daysAgoYMD(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = function (x) {
    return x < 10 ? '0' + x : String(x);
  };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function clickByTextInPage(text) {
  const nodes = Array.prototype.slice.call(document.querySelectorAll('button'));
  const hit = nodes.filter(function (n) {
    return (n.innerText || '').indexOf(text) >= 0;
  })[0];
  if (!hit) return false;
  hit.click();
  return true;
}

export async function passGate(page, ms) {
  const limit = Date.now() + (ms || 25000);
  while (Date.now() < limit) {
    const kind = await page.evaluate(function () {
      if (document.querySelector('.app')) return 'app';
      if (document.querySelector('.setup')) return 'setup';
      if (document.querySelector('.login')) return 'login';
      return '';
    });
    if (kind === 'app') return true;

    if (kind === 'login') {
      await page.evaluate(clickByTextInPage, '先在本机使用');
      await sleep(400);
      continue;
    }

    if (kind === 'setup') {
      await page.evaluate(
        function (v) {
          const el = document.querySelector('.setup input[type="date"]');
          if (!el) return;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(el, v);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        },
        daysAgoYMD(200)
      );
      await sleep(160);
      await page.evaluate(clickByTextInPage, '保存并进入');
      await sleep(500);
      continue;
    }

    await sleep(120);
  }
  throw new Error('等待应用就绪超时（门禁没走完）');
}
