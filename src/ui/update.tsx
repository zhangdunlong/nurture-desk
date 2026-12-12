import { useEffect, useState } from 'react';

/**
 * 「有新版本」提示条。
 *
 * 为什么需要它：这个应用是单页应用，页面开着就不会自己换代码 ——
 * 手机浏览器切后台、锁屏，回来时还是那份老 JS。改了故事库、重新发布之后，
 * 用户看到的第一反应是「没生效」。（这次就是这样：库里已经是 30 篇，
 * 屏幕上还是「6 篇 / 2 批」，因为那份页面从昨天开到现在。）
 *
 * 判断办法：读**当前正在跑**的那份打包文件名，再去要一次入口页，看服务器现在给的是哪一份。
 * 入口页是 `Cache-Control: no-cache`，所以拿到的是最新的；文件名带内容哈希，
 * 名字不同就一定是新版本。
 *
 * 源码模式（vite dev，脚本是 /src/main.tsx）读不到 hashed 资源名，那时整个检测就不启用。
 */

function runningAsset(): string {
  /* 构建产物里入口是首屏加载器用 import() 载入的（见 scripts/boot-loader.mjs），
     页面上没有 <script src=".../assets/xxx.js"> 可查，得先问加载器它载的是哪一份。
     源码模式下加载器整个不存在，退回扫 script 标签，扫不到就返回 ''（检测不启用）。 */
  const w = window as unknown as { __bootAsset?: string };
  const cands = [String(w.__bootAsset || '')];
  const list = Array.prototype.slice.call(document.querySelectorAll('script[src]'));
  for (let i = 0; i < list.length; i++) cands.push(String(list[i].src || ''));
  for (let i = 0; i < cands.length; i++) {
    const hit = cands[i].match(/\/assets\/[A-Za-z0-9._-]+\.js/);
    if (hit) return hit[0];
  }
  return '';
}

export function UpdateBar() {
  const [stale, setStale] = useState(false);
  const current = runningAsset();

  useEffect(
    function () {
      if (!current) return;
      let stop = false;
      function check() {
        // 显式绕开缓存：要的是「服务器现在给的是哪一份」
        fetch('./index.html', { cache: 'no-store' })
          .then(function (r) {
            return r.text();
          })
          .then(function (html) {
            if (stop) return;
            const hit = html.match(/\/assets\/[A-Za-z0-9._-]+\.js/);
            if (hit && hit[0] !== current) setStale(true);
          })
          .catch(function () {
            // 离线或链路断了：下一次（切回前台/轮到轮询）再说，不打扰用户
          });
      }
      function onShow() {
        if (document.visibilityState === 'visible') check();
      }
      document.addEventListener('visibilitychange', onShow);
      // 页面可能一直亮着不被切走，所以再有低频轮询；三分钟一次，代价可以忽略
      const timer = setInterval(check, 180000);
      return function () {
        stop = true;
        document.removeEventListener('visibilitychange', onShow);
        clearInterval(timer);
      };
    },
    [current]
  );

  if (!stale) return null;

  return (
    <div className="updatebar">
      <button
        className="updatebar__go"
        type="button"
        onClick={function () {
          window.location.reload();
        }}
      >
        有新版本，点这里换掉这页
      </button>
      <button
        className="updatebar__x"
        type="button"
        aria-label="先不更新"
        onClick={function () {
          setStale(false);
        }}
      >
        ×
      </button>
    </div>
  );
}
