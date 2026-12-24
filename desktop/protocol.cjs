'use strict';

/**
 * app:// 协议：桌面端的「本地站点」。
 *
 * 为什么不用临时 HTTP 端口：
 *  - 端口每次随机，origin 就每次不同，localStorage / IndexedDB 会全部失效
 *    —— 用户第二次打开应用就「数据没了」；
 *  - 固定端口又会和别的程序（或同时跑的第二份预览）抢端口。
 * 自定义标准协议 app://nurture 的 origin 永远不变，存储天然持久化；
 * /api/* 由同进程的代理转发，页面看到的仍是同源接口，和网页版行为一致。
 */

const fsp = require('node:fs').promises;
const path = require('node:path');
const { protocol } = require('electron');

const SCHEME = 'app';
const HOST = 'nurture';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

function jsonResponse(status, obj) {
  return new Response(JSON.stringify(obj), {
    status: status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function installProtocol(opts) {
  const staticRoot = path.resolve(opts.staticDir);
  const api = opts.api;
  const health = opts.health;

  async function serveStatic(pathname, method) {
    let p = pathname;
    try {
      p = decodeURIComponent(p);
    } catch (e) {
      return new Response('Bad path', { status: 400 });
    }
    if (!p || p === '/') p = '/index.html';
    let fp = path.resolve(staticRoot, '.' + p);
    if (fp !== staticRoot && !fp.startsWith(staticRoot + path.sep)) {
      return new Response('Forbidden', { status: 403 });
    }
    let st = null;
    try {
      st = await fsp.stat(fp);
    } catch (e) {
      st = null;
    }
    if (!st || st.isDirectory()) {
      /* 没有扩展名的路径当作前端路由，回落到 index.html（hash 路由本身用不到，留着兜底） */
      if (!path.extname(p)) {
        fp = path.join(staticRoot, 'index.html');
        try {
          st = await fsp.stat(fp);
        } catch (e) {
          st = null;
        }
      }
    }
    if (!st || !st.isFile()) {
      if (path.extname(p)) return new Response('Not found', { status: 404 });
      return new Response('App shell missing', { status: 500 });
    }
    const ext = path.extname(fp).toLowerCase();
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
    };
    if (method === 'HEAD') return new Response(null, { status: 200, headers });
    const buf = await fsp.readFile(fp);
    return new Response(buf, { status: 200, headers });
  }

  protocol.handle(SCHEME, async function (request) {
    const u = new URL(request.url);
    const pathname = u.pathname || '/';

    if (pathname === '/__desktop/health') {
      return jsonResponse(200, health());
    }

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const headers = {};
      try {
        request.headers.forEach(function (v, k) {
          headers[k] = v;
        });
      } catch (e) {
        // 没有头也不影响
      }
      let body = Buffer.alloc(0);
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        try {
          const ab = await request.arrayBuffer();
          body = Buffer.from(ab);
        } catch (e) {
          body = Buffer.alloc(0);
        }
      }
      const r = await api.call({
        method: request.method,
        path: pathname + (u.search || ''),
        headers: headers,
        body: body,
      });
      return new Response(r.body, { status: r.status, headers: r.headers });
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 });
    }
    return serveStatic(pathname, request.method);
  });
}

module.exports = { SCHEME, HOST, registerScheme, installProtocol };
