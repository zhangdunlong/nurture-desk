#!/usr/bin/env node
/**
 * 跨域链路验收：网页在 CF 边缘、数据在家里，中间隔着浏览器的同源策略。
 *
 * 这条路只有三种坏法，而且全都不报错：
 *   1. 预检（OPTIONS）回不出来 → 浏览器一个字节都不发，界面上是「登录一直失败」；
 *   2. 响应缺 Access-Control-Allow-Origin → 读 body 时抛错，报的是 CORS 而不是真实原因；
 *   3. 错误响应（401/403/500）漏了 CORS 头 → 浏览器只报 CORS 错，把
 *      「密码错了」这种真话盖掉，人只会一直重试密码。
 *
 * 所以这里逐条对着真实服务端验，而不是看代码有没有写。
 *
 * 用法：node scripts/cf-link-check.mjs
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_PRIMARY_HOST, SITE_ORIGIN_SUFFIX } from './lib/site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8821;
const ORIGIN_OK = 'https://' + SITE_PRIMARY_HOST;
const ORIGIN_BAD = 'https://not-mine.example.com';

let pass = 0;
let fail = 0;

function ok(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    console.log('  ✗ ' + name + (detail ? '  →  ' + detail : ''));
  }
}

function req(method, p, headers) {
  return new Promise(function (resolve) {
    const r = http.request(
      { host: '127.0.0.1', port: PORT, path: p, method: method, headers: headers || {} },
      function (res) {
        let body = '';
        res.on('data', function (c) {
          body += c;
        });
        res.on('end', function () {
          resolve({ status: res.statusCode, headers: res.headers, body: body });
        });
      }
    );
    r.on('error', function (e) {
      resolve({ status: 0, headers: {}, body: String(e && e.message) });
    });
    r.end();
  });
}

async function waitUp() {
  for (let i = 0; i < 60; i++) {
    const r = await req('GET', '/healthz');
    if (r.status === 200) return true;
    await new Promise(function (s) {
      setTimeout(s, 250);
    });
  }
  return false;
}

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wb-link-'));
let srv = null;

function cleanup() {
  if (srv && !srv.killed) srv.kill();
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* 清不掉不影响结论 */
  }
}

process.on('exit', cleanup);
process.on('SIGINT', function () {
  cleanup();
  process.exit(130);
});

console.log('[cf-link] 启动一次性服务端（临时数据目录）…');
srv = spawn('python', ['server.py'], {
  cwd: path.join(ROOT, 'deploy'),
  env: Object.assign({}, process.env, {
    WORKBENCH_PORT: String(PORT),
    WORKBENCH_DATA: path.join(tmp, 'data'),
    WORKBENCH_ARCHIVE_DIR: path.join(tmp, 'archive'),
    WORKBENCH_ALLOW_ORIGIN: SITE_ORIGIN_SUFFIX,
    WORKBENCH_ARCHIVE_HOURS: '24',
  }),
  stdio: 'ignore',
});

if (!(await waitUp())) {
  console.error('[cf-link] 服务端没起来，检查 deploy/server.py');
  cleanup();
  process.exit(1);
}

console.log('\n[1] 链路探针');
{
  const r = await req('GET', '/api/link/probe');
  ok('探针 200', r.status === 200, 'HTTP ' + r.status);
  ok('探针是 JSON', String(r.headers['content-type'] || '').indexOf('json') >= 0);
  ok('探针不回话内容以外的东西', r.body.indexOf('"ok": true') >= 0);
  ok('同源请求不带跨域头', !r.headers['access-control-allow-origin'], '不该出现 ACAO');
}

console.log('\n[2] 响应头（白名单内）');
{
  const r = await req('GET', '/api/link/probe', { Origin: ORIGIN_OK });
  ok('回具体的 Origin，不是 *', r.headers['access-control-allow-origin'] === ORIGIN_OK, String(r.headers['access-control-allow-origin']));
  ok('Vary 只出现一次', String(r.headers.vary || '') === 'Origin', 'vary=' + r.headers.vary);
  ok('允许带凭据', r.headers['access-control-allow-credentials'] === 'true');
}

console.log('\n[3] 响应头（白名单外）');
{
  const r = await req('GET', '/api/link/probe', { Origin: ORIGIN_BAD });
  ok('不放行陌生来源', !r.headers['access-control-allow-origin'], '不该给外来域发 ACAO');
  ok('但请求本身照常完成', r.status === 200, 'HTTP ' + r.status);
}

console.log('\n[4] OPTIONS 预检');
{
  const r = await req('OPTIONS', '/api/auth/login', {
    Origin: ORIGIN_OK,
    'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'authorization,content-type',
  });
  ok('预检 204', r.status === 204, 'HTTP ' + r.status);
  ok('允许 POST', String(r.headers['access-control-allow-methods'] || '').indexOf('POST') >= 0);
  ok(
    '允许 Authorization 头（Bearer 全靠它）',
    String(r.headers['access-control-allow-headers'] || '').toLowerCase().indexOf('authorization') >= 0
  );
  ok('允许 Content-Type 头', String(r.headers['access-control-allow-headers'] || '').toLowerCase().indexOf('content-type') >= 0);
  ok('预检结果可缓存一天', r.headers['access-control-max-age'] === '86400');
  ok('预检本身不被缓存', String(r.headers['cache-control'] || '').indexOf('no-store') >= 0);
}
{
  const r = await req('OPTIONS', '/api/auth/login', { Origin: ORIGIN_BAD, 'Access-Control-Request-Method': 'POST' });
  ok('陌生来源预检直接 403', r.status === 403, 'HTTP ' + r.status);
}

console.log('\n[5] 错误响应也带跨域头（否则真话会被 CORS 错盖掉）');
{
  const r = await req('GET', '/api/state', { Origin: ORIGIN_OK });
  ok('未登录是 401', r.status === 401, 'HTTP ' + r.status);
  ok('401 带 ACAO', r.headers['access-control-allow-origin'] === ORIGIN_OK);
}
{
  const r = await req('POST', '/api/backup/run', {
    Origin: ORIGIN_OK,
    'Content-Type': 'application/json',
    'Content-Length': '0',
  });
  ok('未登录触发归档是 401', r.status === 401, 'HTTP ' + r.status);
  ok('401 带 ACAO', r.headers['access-control-allow-origin'] === ORIGIN_OK);
}

console.log('\n[6] 静态资源不该挂跨域头');
{
  const r = await req('GET', '/healthz', { Origin: ORIGIN_OK });
  ok('/healthz 没有 ACAO', !r.headers['access-control-allow-origin']);
}

console.log('\n[7] 前端产物带着数据线路');
{
  const r = await new Promise(function (resolve) {
    const p = spawn(process.execPath, ['scripts/ship-cf.mjs', '--check'], { cwd: ROOT });
    let out = '';
    p.stdout.on('data', function (c) {
      out += c;
    });
    p.on('close', function (code) {
      resolve({ code: code, out: out });
    });
  });
  ok('ship:cf --check 通过', r.code === 0, r.code ? r.out.trim() : '');
}

cleanup();
console.log('\n[cf-link] 通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
