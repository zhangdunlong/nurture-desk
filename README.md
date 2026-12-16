# 暖橙育儿台 · Nurture Desk

一个给自己家用的育儿记录台。孕期到新生儿阶段的记录、喂养、睡眠、成长、产检费用，
多人（爸妈、月嫂、爷爷奶奶）在同一份记录上协作，离线可用，数据默认只存在自己手里。

不是 SaaS，没有公开注册入口，没有第三方统计，也不把数据卖给谁 —— 它就是一台服务器加一个网页。

> **在线体验**：<https://work.zhangdunlong.com/>
> 作者自己家的实例，页面和数据都由作者自己的服务器直接提供。
> 游客可以逛界面和介绍页；要写入记录需要邀请码。
>
> 这个直连域名只有 IPv6 地址，纯 IPv4 网络会打不开。
> 那种网络请走备用入口 <https://bb.zhangdunlong.com/>（经 Cloudflare 回源，会慢一些）。

---

## 它解决什么

- **两个人同时记，不会打架。** 每条记录带 `updatedAt`，服务端按时间取舍，页面不提供"覆盖对方"的按钮。
- **信号差也能用。** 页面预先加载，写入先落本地，联网后再同步；断网不丢记录。
- **换手机不丢数据。** 归档可以导出成 zip，存到自己的云盘（WebDAV），随时导回。
- **不用给孩子起个账号。** 一家一个「家」，成员靠邀请码加入，没有公开注册入口。

---

## 快速开始（本地）

```bash
npm install
cp .env.example .env.production     # 把域名改成你自己的（本地预览可以全部留空）
npm run dev                          # http://127.0.0.1:5199
```

后端是单文件 Python，零第三方依赖：

```bash
cd deploy
WORKBENCH_PORT=8800 WORKBENCH_DATA=./data python3 server.py
```

首次启动会打印两个推送令牌（资讯、绘本），并生成 `data/` 目录。
**`deploy/data/` 里是真实账号与会话，已在 `.gitignore` 中排除，不要提交。**

---

## 配置：域名与线路

页面和数据的域名是分开的，`.env.production` 里填下面这些变量（完整模板见 `.env.example`）：

| 变量 | 作用 | 典型值 |
| --- | --- | --- |
| `SITE_PRIMARY_HOST` | 页面主入口（可选，静态站单独托管在 CDN 时填） | `app.example.com` |
| `SITE_DIRECT_HOST` | 直连入口（DNS 直指你的服务器，最快） | `direct.example.com` |
| `SITE_API_HOST` | 数据兜底入口（隧道回源，什么网络都能连） | `api.example.com` |
| `SITE_ENTRY_HOST` | 过渡入口（先探测再跳，兼容 IPv4/IPv6 的对外入口） | `entry.example.com` |
| `SITE_ORIGIN_SUFFIX` | 跨域白名单父域 | `.example.com` |

还有一行 `VITE_API_LANES`，是前端取数的优先顺序：

```
VITE_API_LANES="https://direct.example.com#直连#direct,https://api.example.com#隧道#tunnel"
```

启动时探一次，哪条通用就用哪条；会话中途某条断了会自动换。
**页面自己的域名不要写进这张表** —— 会被判成同源，去请求静态主机的 `/api`（404），整站连不上后端。

只想单机跑？全部留空即可，前端会自动走同源。

---

## 自检

改完代码先跑这几条，它们覆盖了「看起来正常、实际坏了」的典型场景：

```bash
npm test              # 单元测试（570 项）
npm run build         # 类型检查 + 构建 + 注入重试加载器
npm run lint:compat   # 目标环境是 Chromium 83（2020 年的 WebView），禁用更新的语法
npm run check:security  # 起隔离实例，32 项安全断言
npm run check:csp     # 真 Chrome 打开页面，验证 CSP 没把页面打死
npm run check:a11y    # 无障碍：单一 h1 层级、弹层焦点与 Esc（要先起 npm run dev）
npm run check:sheet   # 底部弹层手势：跟手拖动、松手按速度判定、点 × 有退场（要先 npm run build）
npm run check:stepper # 数字步进器：起点、步长、边界、长按连发、键入仍可见（要先起 npm run dev）
npm run check:swipe   # 侧滑操作行：关着点不到、跟手与橡皮筋、速度判定、一次只开一行、减弱动态效果（要先起 npm run dev）
npm run check:toast   # 保存后的轻提示：位置、撤销是否真删、按住不消失（要先起 npm run dev）
npm run check:motion  # 界面微交互：底栏指示块滑动、进度环落位、柱条生长、折叠展开、减弱动态效果（要先起 npm run dev）
npm run check:privacy # 开源前自查：域名、令牌、本机路径、设备号
npm run check:samples # 样本数据人工复核：把像真实记录的行挑出来给人确认
```

`check:security` 和 `check:csp` 会自己起隔离实例（临时端口 + 临时数据目录），
不碰你的真实数据，跑完自动清理。

`check:privacy` 抓不到「长得完全正常的一行真实记录」——一条费用、一次就诊日期、
一个真实医院名，正则看不出真假。`check:samples` 专门补这个缺口：默认扫 `scripts/data/`，
把可疑的记录按条列出来并说明原因，你逐条确认是虚构的才放行。确认结果按内容存在
`.sample-review.json`（不入库），改动过的记录下次会重新提示。提交前可以只扫暂存区：

```bash
npm run check:samples -- --staged
npm run check:samples -- --interactive   # 逐条问，而不是一次性确认全部
```

### 隐私自查

`npm run check:privacy` 有两类规则：

- **通用规则**写在 `scripts/check-privacy.mjs` 里：凭据形态、本机绝对路径、身份证/手机号、
  公网 IPv6、云账号 ID、私钥块。
- **本机黑名单**放在 `.privacy-denylist`（不入库）：你自己的域名、设备序列号、家庭标识。
  一行一个，`#` 开头是注释。

```bash
npm run check:privacy            # 扫发布范围
npm run check:privacy -- --all   # 连临时目录、截图一起扫
npm run check:privacy -- --strict # 有命中就退出码 1（CI 用）
```

---

## 部署

**静态站**：`npm run build` 之后把 `dist/` 传到任意静态托管（Cloudflare Pages / Netlify / Vercel）。
`scripts/ship-cf.mjs` 会额外生成 `_headers`，给 `index.html` 短缓存、给带哈希的 assets 长缓存 ——
这条很要紧：缓存了 `index.html`，用户会一直拿到指向旧哈希的旧页面。

**API**：`deploy/server.py`，单文件、只用标准库。可以直接跑在一台常开的机器上（低功耗小主机、
旧手机 + Termux 都行）。前面套一层 Caddy 做 TLS 终结：

```bash
export SITE_DIRECT_HOST=direct.example.com
export CF_API_TOKEN=<给 DNS-01 签发用的 token>
# 把 deploy/caddy-work.snippet 追加进 Caddyfile
```

**跨域**：前后端不同域时，服务端要设 `WORKBENCH_ALLOW_ORIGIN=.example.com`（父域形式），
否则浏览器会把 `/api` 全部拦掉 —— 而 `/healthz` 照样 200，日志里看不出任何异常。

---

## 目录

```
src/                     前端（React 18 + hash 路由，无 UI 框架）
  pages/                 页面：记录、时间轴、喂养、睡眠、成长、协作、取名…
  data/                  状态、API 客户端、线路探测
  lib/                   纯函数：孕周、单位换算、故事、取名、邀请链接…
deploy/
  server.py              后端（标准库，单文件）
  photostore.py          照片存取（路径校验在内）
  cloudbridge.py         WebDAV 归档
  workers/               CDN 边缘的过渡页（探测网络后跳转）
scripts/                 验收脚本（每条都对应一次真实故障）
tools/                   资讯采集、绘本抓取等离线工具
docs/                    设计与审计文档
```

---

## 隐私

- 记录默认只存在你自己的服务器上；只有你自己开启云盘备份，归档才会传到**你自己的**云盘。
- 没有第三方统计、没有广告、没有埋点 SDK。
- 资讯与绘本模块会主动去外部站点抓取公开内容，这是唯一的外部请求来源，可以关掉。
- 口令用 PBKDF2（260k 轮）加盐存储；老版本（120k）的哈希在登录成功后自动升级，用户无感。

---

## 许可

MIT
