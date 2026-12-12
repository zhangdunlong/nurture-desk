#!/usr/bin/env python3
"""把一个「永远是最新」的联通云盘登录二维码摆到浏览器里。

为什么要这个：wocloud 的登录码 60 秒过期。用图片发给人的话，从发出到人拿起
手机往往已经过半，扫上去就是「二维码已过期」。所以这里不存图，每次请求都
现场向手机取一次 —— 页面上看到的永远是当前有效的那一张。

手机侧要有一条常驻的 `wocloud login` 守护在刷码，二维码落在
/opt/wocloud-home/.wocloud/login-qr.png。

用法：
    python tools/qr-live.py            # 打开 http://127.0.0.1:8899/
"""
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ADB = os.environ.get("ADB", "adb")
# 设备序列号不写死：先跑 `adb devices` 看，再 export ADB_SERIAL=...
SERIAL = os.environ.get("ADB_SERIAL", "")
PORT = int(os.environ.get("QR_PORT", "8899"))
# 手机侧（Android 命名空间）的二维码路径；chroot 里的 /opt 挂在 rootfs 下
QR_PATH = os.environ.get(
    "QR_PATH", "/data/local/droidvm/rootfs/opt/wocloud-home/.wocloud/login-qr.png"
)

PAGE = """<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>联通云盘授权码</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center;
    justify-content: center; flex-direction: column; gap: 18px;
    font: 15px/1.6 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    background: #f6f7f9; color: #1b1d21;
  }
  @media (prefers-color-scheme: dark) {
    body { background: #15171c; color: #ecedf0; }
    .card { background: #1e2128 !important; box-shadow: none !important; }
    .hint { color: #a7adb8 !important; }
  }
  .card {
    background: #fff; border-radius: 18px; padding: 22px 24px;
    box-shadow: 0 10px 34px rgba(16, 20, 30, .10); text-align: center;
  }
  img { width: 300px; height: 300px; image-rendering: pixelated; display: block; }
  .title { font-size: 17px; font-weight: 600; margin-bottom: 4px; }
  .hint { color: #6b7280; font-size: 13px; margin-top: 12px; }
  .bad { color: #b42318; }
</style>
<div class="card">
  <div class="title">联通云盘 · 扫码授权</div>
  <div class="hint">手机：我的 → 右上角「扫一扫」→ 确认登录</div>
  <img id="qr" alt="二维码">
  <div class="hint" id="st">加载中…</div>
</div>
<script>
  // 3 秒换一次。加 ?t= 是为了绕开缓存，否则浏览器会一直显示第一张。
  async function tick() {
    const t = Date.now();
    await new Promise((res) => {
      const i = document.getElementById('qr');
      i.onload = res; i.onerror = res;
      i.src = '/qr.png?t=' + t;
      setTimeout(res, 2500);
    });
    document.getElementById('st').textContent = '已刷新 · ' + new Date().toLocaleTimeString();
  }
  tick();
  setInterval(tick, 3000);
</script>
"""


class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/qr.png"):
            try:
                out = subprocess.run(
                    [ADB, "-s", SERIAL, "exec-out", "su -c 'cat %s'" % QR_PATH],
                    capture_output=True, timeout=15,
                )
                body = out.stdout
                if not body.startswith(b"\x89PNG"):
                    raise RuntimeError("手机没给出 PNG（登录守护可能没在跑）")
                self.send_response(200)
                self.send_header("Content-Type", "image/png")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store, max-age=0")
                self.end_headers()
                self.wfile.write(body)
            except Exception as e:  # noqa: BLE001
                msg = ("取不到二维码: %s" % e).encode()
                self.send_response(503)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(msg)))
                self.end_headers()
                self.wfile.write(msg)
            return
        body = PAGE.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *a):
        sys.stderr.write("[qr] " + (fmt % a) + "\n")


if __name__ == "__main__":
    if not SERIAL:
        sys.exit("请先设 ADB_SERIAL：adb devices 里那一列就是（export ADB_SERIAL=xxxx）")
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    print("二维码页面: http://127.0.0.1:%d/  （%s）" % (PORT, SERIAL), flush=True)
    srv.serve_forever()
