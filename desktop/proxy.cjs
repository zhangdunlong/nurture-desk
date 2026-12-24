'use strict';

/**
 * 桌面端的 API 代理：把界面里的 /api/* 请求转发到服务器。
 *
 * 为什么要主进程代转，而不是让页面直接跨域请求：
 *  - 页面的来源是 app://nurture（打包在本地），跨域请求会被服务端的
 *    Origin 白名单拦下，还多一次预检；
 *  - 网页版的「直连 / 隧道」两条线路和超时策略都在页面里，桌面端
 *    在进程里做同样的事更直接，也不受 CORS 影响。页面只看到同源 /api。
 *
 * 失败语义：一条线路连不上（超时/拒绝）就换下一条；全部连不上返回 502 JSON，
 * 前端按既有的「服务端不可用」路径自动降级到本机模式（IndexedDB）。
 */

const http = require('node:http');
const https = require('node:https');

/** 请求方向不转发的头：逐跳头、Host、以及会让上游返回压缩体的 Accept-Encoding */
const REQ_SKIP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'host',
  'accept-encoding', 'origin', 'referer',
]);

/** 响应方向不转发的头：逐跳头、CORS 头（同源不需要）与长度/编码（我们要重新算） */
const RES_SKIP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
  'access-control-allow-origin', 'access-control-allow-credentials',
  'access-control-allow-headers', 'access-control-allow-methods',
  'access-control-expose-headers',
  'content-encoding', 'content-length',
]);

function timeoutFor(lane) {
  if (lane.kind === 'direct') return 6000;
  if (lane.kind === 'tunnel') return 18000;
  return 15000;
}

function requestOnce(lane, req) {
  return new Promise(function (resolve) {
    let done = false;
    function finish(v) {
      if (!done) {
        done = true;
        resolve(v);
      }
    }
    let u;
    try {
      u = new URL(lane.base);
    } catch (e) {
      finish({ ok: false, error: 'bad upstream' });
      return;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      finish({ ok: false, error: 'bad protocol' });
      return;
    }
    const mod = u.protocol === 'http:' ? http : https;
    const headers = {};
    const src = req.headers || {};
    const keys = Object.keys(src);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (src[k] == null) continue;
      if (REQ_SKIP.has(k.toLowerCase())) continue;
      headers[k] = src[k];
    }
    headers.host = u.host;
    const body = req.body && req.body.length ? req.body : null;
    headers['content-length'] = String(body ? body.length : 0);
    const client = mod.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || undefined,
        method: req.method || 'GET',
        path: req.path,
        headers: headers,
        timeout: timeoutFor(lane),
      },
      function (res) {
        const chunks = [];
        res.on('data', function (c) {
          chunks.push(c);
        });
        res.on('error', function (e) {
          finish({ ok: false, error: 'response: ' + e.message });
        });
        res.on('end', function () {
          const outHeaders = {};
          const names = Object.keys(res.headers || {});
          for (let i = 0; i < names.length; i++) {
            const k = names[i];
            const v = res.headers[k];
            if (v == null || RES_SKIP.has(k.toLowerCase())) continue;
            outHeaders[k] = v;
          }
          finish({
            ok: true,
            status: res.statusCode || 502,
            headers: outHeaders,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    client.on('timeout', function () {
      client.destroy(new Error('timeout'));
    });
    client.on('error', function (err) {
      finish({ ok: false, error: err.message });
    });
    if (body) client.write(body);
    client.end();
  });
}

function createApiProxy(getLanes) {
  const state = { active: '' };

  /** 上次成功的线路排第一，其余按原顺序兜底 */
  function ordered() {
    const ls = getLanes();
    if (!ls.length) return [];
    const out = [];
    let rest = ls;
    if (state.active) {
      const hit = ls.filter(function (l) {
        return l.base === state.active;
      })[0];
      if (hit) {
        out.push(hit);
        rest = ls.filter(function (l) {
          return l !== hit;
        });
      }
    }
    return out.concat(rest);
  }

  async function call(req) {
    const lanes = ordered();
    if (!lanes.length) {
      return {
        status: 503,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        body: Buffer.from(JSON.stringify({ ok: false, error: 'desktop: 未连接服务器' })),
      };
    }
    const errors = [];
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i];
      const r = await requestOnce(lane, req);
      if (r.ok) {
        state.active = lane.base;
        return r;
      }
      errors.push((lane.label || '线路') + ' ' + r.error);
    }
    return {
      status: 502,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: Buffer.from(JSON.stringify({ ok: false, error: 'desktop: 服务器连不上（' + errors.join('；') + '）' })),
    };
  }

  return { call: call, state: state, ordered: ordered };
}

module.exports = { createApiProxy, requestOnce };
