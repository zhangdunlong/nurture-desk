# 安全评估与加固报告

**对象**：育儿工作台（`nurture-desk`）—— Vite/React 前端 + 单文件 Python 服务端（手机 chroot）+ CF Pages / cloudflared
**日期**：2026-12-12
**方法**：代码审计 → 隔离实例真实 HTTP 攻击测试 → 真机部署 → 线上实测
**判定口径**：每条结论都标 **确认**（有可复现响应/代码位置）或 **待验证**（需额外条件）。间接信号一律不升级为确认。

---

## 一、结论

| 阶段 | 结果 |
|---|---|
| 修复前 | **12 项确认级发现**：2 High / 5 Medium / 5 Low |
| 修复后 | `npm run check:security` **32/32 通过，0 项确认级发现** |
| 现网兼容 | 3 个老账号（120k、无 `rounds`）**零迁移**可登录，登录后哈希自动升到 260k（已实证） |
| 回归 | `npm test` 521 通过 · `check:regcode-ui` 16/16 · `regcode-check` 43/43 · `lint:compat` 0 违规 · `check:csp` 12/12 |
| 真机 | 已部署到实际服务设备（序列号不入档），`healthz=200`、安全头全部生效、CORS 回显正常 |

两条高危都不是理论风险，是跑出来的：

1. **邀请名额可被并发直接绕过**：一张 `maxUses=10` 的码，24 个并发注册**全部成功**（超发 2.4 倍）。
2. **普通成员可整库清空发起人的记录**：`POST /api/state?mode=replace {events:[],profile:null}` 返回 **200**，发起人事件被清零。

---

## 二、威胁模型

**资产**：产检与育儿记录、宝宝档案、账号口令哈希、会话 token、报告单照片、注册邀请码。
**信任边界**：公网 → CF 边缘 → cloudflared / Caddy（同机反代）→ `127.0.0.1:8800` → `data/*.json`、`files/<hid>/`。
**攻击者模型**：

| 角色 | 能力 | 关注点 |
|---|---|---|
| 持码家庭成员 | 有合法会话 | 内部越权：能否删/读别人数据、能否超发名额 |
| 无账号外部人 | 只拿到域名 | 能否枚举、爆破、绕过准入 |
| 同机/同网进程 | 本机或内网可达 8800 | 能否读文件、伪造来源 IP |
| 供应链/配置 | — | 安全头缺失、版本指纹、日志泄密 |

**STRIDE 摘要**：Spoofing → 登录限速与来源识别；Tampering → 状态合并与整库替换权限；Info Disclosure → 未鉴权接口与日志；DoS → 写入配额与登录锁放大；Elevation → `role`/`is_host` 校验。

---

## 三、发现与修复

### High

| # | 问题 | 证据（修复前） | 修复 | 位置 |
|---|---|---|---|---|
| SEC-12 | **邀请名额 TOCTOU 竞态** | 一张 10 人码，24 并发注册成功 **24** 个 | 注册/发码/改名额全部串进 `REG_LOCK`，PBKDF2 在锁外算 | `server.py:144`、`register_account()` `:877` |
| SEC-08 | **成员可整库替换（清空）数据** | member `?mode=replace` → 200，发起人事件归零 | `mode=replace` 仅限 `role=owner`，成员只能增量合并 | `_do_state()` |

### Medium

| # | 问题 | 证据 | 修复 | 位置 |
|---|---|---|---|---|
| SEC-02 | 服务端全站无安全头 | 仅 `Content-Type`/`Cache-Control`/CORS | 统一注入 nosniff / XFO DENY / CSP / Referrer / Permissions / HSTS | `SECURITY_HEADERS` `:196` |
| SEC-13 | **登录锁按连接来源分桶，反代后全站共用一把锁** | 一个账号连错 5 次 → **所有账号登录 429** | 改 `(来源, 账号)` 双维 + 来源级 30 次兜底；仅回环请求采信 `CF-Connecting-IP` | `_client_key()` `:1357` |
| SEC-11 | 状态写入无元素级配额 | 2 万条 / 3.1 MB 被整包接受（200） | 单次 ≤5000、总量 ≤50000，超出 413 | `:114-115` |
| SEC-14 | 口令策略过弱 | `123456` 注册成功 | 禁纯数字 + 23 条常见口令黑名单 + 上限 128 | `pw_problem()` `:677` |
| SEC-01 | 推送令牌明文进日志 | `[news] 推送令牌 <24 字节>` | 只打印前 4 位 + 文件路径 | `main()` |
| SEC-16* | 账号/会话文件权限 | **待验证**：Windows `stat` 无 POSIX 语义，`0666` 不可作数 | `_write_json` 落盘后显式 `chmod 0600` | `_write_json()` |

### Low

| # | 问题 | 修复 |
|---|---|---|
| SEC-03 | `Server: NurtureDesk/2.0 Python/3.13.14` 泄漏版本 | 收敛为 `nurture-desk`，清空 `sys_version`（`:976`） |
| SEC-04 | CORS 只比主机名不比协议，`http://` 同域也被放行 | 生产域名只认 https，明文仅放行 `127.0.0.1`/`localhost`（`origin_allowed()` `:223`） |
| SEC-05 | 无 cookie 会话却回 `Allow-Credentials: true` | 删除该头，认证只走 Bearer |
| SEC-10 | 持码人注册重名可探知用户名 | 提示中性化为「这个用户名不能用」（**接受**：见下方说明） |
| SEC-15 | PBKDF2 迭代 120000，低于 OWASP 建议 | 新写入 260000 + **登录时渐进升级**（`verify_pw()` `:653`） |

\* SEC-16 在报告里保留为「待验证」，不在 32 项断言内计数。

### 被主动降级/否决的两条

- **「文件权限 0666」不作为漏洞上报**：这是 Windows 上 Node `stat` 的平台语义，不是真实 ACL。需要在手机 chroot 内用 `stat -c %a` 复核，已写进待办。
- **「用户名枚举」定为接受风险**：`if not rec: 403` 在重名校验**之前**，没有有效邀请码根本到不了 409。断言据此改为「**无有效注册码时问不出用户名是否存在**」，这才是真判据。

### 已确认无问题（避免重复排查）

- 路径穿越：`_file()` 用 `normpath` + `realpath` + 前缀校验；`photostore` 用 `ID_RE`/`HID_RE` 白名单拼路径。实测 7 种穿越写法全部拿不到 `server.py` / `users.json`。
- 跨家隔离：新家 token 读不到本家 `state`，成员名单不含本家人。
- 前端注入面：无 `dangerouslySetInnerHTML`/`innerHTML`/`eval`；外链全部 `rel="noopener noreferrer"`；`url` 入库前校验 `startswith("http")`。
- 除登录/改密外所有业务接口未登录均 401；owner-only 接口对 member 均 403。

---

## 四、验证矩阵

| 检查 | 命令 | 结果 |
|---|---|---|
| 安全审计（隔离实例 + 真实 HTTP） | `npm run check:security` | **32/32** |
| CSP 不白屏（Chrome 实测） | `npm run check:csp` | **12/12**，0 违规 |
| 双码体系服务端 | `node scripts/regcode-check.mjs <base>` | **43/43** |
| 邀请码界面 | `npm run check:regcode-ui` | **16/16** |
| 单元测试 | `npm test` | **521 passed** |
| 兼容闸门（Chromium 83） | `npm run lint:compat` | **0 处违规 / 154 文件** |
| 真机安全头 | `curl -D- 127.0.0.1:8800/`（手机内） | 6 项全在，`Server: nurture-desk` |
| 真机鉴权 | `POST /api/regcodes/set`、`/api/state?mode=replace` | 均 **401** |
| 老账号兼容 | 手工降级为 120k/无 rounds 后登录 | **200**，`rounds` 自动变 260000 |

复现进攻测试：`node scripts/security-audit.mjs`（自起隔离实例，端口 8813，用完自动清理）。

---

## 五、残留风险（未修，需决策）

| # | 风险 | 影响 | 建议 |
|---|---|---|---|
| R1 | **IPv6 直连 8800 是明文 HTTP** | 走这条链路时口令与 token 明文过网 | 只把 HTTPS 域名发给家人；必要时在 Caddy 侧强制跳转，或停用直连 |
| R2 | PBKDF2 260k < OWASP 600k | 离线爆破成本约为建议值 43% | 手机换机或性能允许时调 `PBKDF2_ROUNDS` |
| R3 | 口令最短 6 位、无复杂度 | 弱口令仍有空间 | 已有黑名单 + 邀请码准入 + 限速兜底；不建议强上复杂度（会把口令写进便签） |
| R4 | CSP `script-src` 保留 `'unsafe-inline'` | XSS 缓解弱于 nonce/hash | boot-loader 是内联脚本；后续可改 nonce 收紧 |
| R5 | **云盘归档未加密** | 全量 zip（含产检、宝宝信息）落在第三方云盘 | 归档前做口令加密（zip AES 或 age） |
| R6 | 无安全审计日志 | 登录失败、改密、发码无留痕 | 追加 `security.log`（只记时间/来源/事件，不记口令） |
| R7 | 会话无设备管理/批量吊销 | 只有改密时踢掉其它会话 | 增加「登录设备」列表与单条吊销 |
| R8 | 除登录外无通用限速 | 已登录者可高频写 | 配额已挡容量；可按来源加令牌桶 |

---

## 六、待执行（需主人）

1. **CF Pages 主站未部署**：`dist/_headers` 已含新安全头，但需要凭据才能上传：
   ```
   CLOUDFLARE_API_TOKEN=<你的 token> npx wrangler pages deploy dist --project-name=<项目名> --branch=main
   ```
   token 请以纯文本提供（截图 OCR 会错位，历史已踩过）。
2. **手机侧复核文件权限**：`su -c "stat -c %a /data/local/droidvm/rootfs/opt/workbench/data/users.json"`，期望 `600`。
3. **建议家人各改一次密码**：3 个账号目前仍是 120k 老哈希，登录一次即自动升级；改密会额外轮换盐。

---

## 七、本次改动清单

| 文件 | 改动 |
|---|---|
| `deploy/server.py` | 安全头、口令策略、PBKDF2 渐进升级、`REG_LOCK`（注册/发码/改名额）、`mode=replace` 仅 owner、写入配额、限速双维分桶、日志去密、`chmod 0600`、`hid` 白名单、版本头收敛、CORS 去凭据、错误响应不再回 `str(e)` |
| `scripts/ship-cf.mjs` | `_headers` 增加 CSP / XFO / Permissions-Policy / HSTS |
| `src/pages/Tour.tsx` | 隐私表述改为与代码事实一致 |
| `docs/00-plan.md` | 同步该表述 |
| `scripts/security-audit.mjs` | 新增：32 项安全断言（含老哈希兼容与升级） |
| `scripts/csp-smoke.mjs` | 新增：CSP 不白屏冒烟 |
| `package.json` | 新增 `check:security`、`check:csp` |
