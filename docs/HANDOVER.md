# 暖橙育儿台（nurture-desk）· 交接文档

> 更新：2026-12-18 晚 ｜ 最新提交：`6b514a5`（已推送 GitHub `origin/main`）
> 适用对象：接手本项目的下一位工程师 / 智能体。先读这份文档，再读 `.workbuddy/memory/` 最近三天的日记。

---

## 1. 一分钟了解

- **是什么**：自家用的孕期 → 产褥期 → 婴儿期记录台（记录、时间轴、喂养/睡眠、成长、产检、费用、选品、月子餐、取名、故事、协作）。私有部署，一个家庭一个「家」，靠邀请码加入，没有公开注册。
- **技术栈**：React 18 + TypeScript + Vite 5.4（hash 路由，无 UI 框架）；纯函数库在 `src/lib/`；单测 Vitest；E2E 用 `puppeteer-core` 驱动本机 Chrome；后端是单文件、零第三方依赖的 Python 标准库服务 `deploy/server.py`。
- **数据流**：浏览器 IndexedDB 为主（离线优先，写入先落本机，防抖后推送）；服务端按 `id + updatedAt` 合并；支持本地模式（无后端时照常可用）；可选 WebDAV 导归档；无第三方统计。
- **当前体量**：45 个测试文件 / 676 条单测全过；`lint:compat` 192 个文件 0 违规；线上、Pages 预览、自建站、手机端同一个构建 `5d173158f67ba560ec7a38dbdba4db80`（`index-C57DW5Wh.js` / `index-CH2VXbeR.css`）。
- **最新已上线改动**：底部导航重排与自定义（默认四格「首页·记录·功能·我的」，2–5 格可配，同步个人/家庭）；主题与背景随账号同步；孕期首屏「今天 + 宝宝这一周」在手机端压缩为紧凑一屏（卡 660 → 469px）；品牌名称/图标按设备本机保存。
- **仓库**：`origin` 指向 GitHub 仓库 `nurture-desk`（真实 owner/域名见本机 git 配置、README 与 `.env.production`），`main` 已推送至 `6b514a5`。工作区干净（本交接文档加入后会多一个提交/文件）。

---

## 2. 用户偏好与协作方式（重要）

1. **用简体中文沟通**。先给结论，再给依据；汇报具体（改了哪些文件、前后实测数字、跑了哪些测试、部署校验结果），不要只说「已优化」。
2. **自主闭环**：调研 → 方案取舍 → 实现 → `tsc` + `lint:compat` + `vitest` + 相关 E2E → `npm run build` → 部署 → 线上/手机端校验 → `git commit` → 写 `.workbuddy/memory/YYYY-MM-DD.md` → 中文汇报。没实测过的不要写「通过」。
3. **交互改动要有实测依据**：用户会直接发现「手机端改了没变化」「按钮太小/卡占满屏」。改 UI 前用 390×844（手机）和 1280×900（桌面）截图量高度、看横向溢出；尽量保留原有 `data-*` 钩子和断言，确需改断言要说明旧断言为何过时。
4. **隐私与开源**：这个仓库会推 GitHub。绝不提交 `.env`、`.env.production`、`deploy/data/`、`.private/`、`.workbuddy/`、`shots/`、`dist/`、`promo/`、`.privacy-denylist`、`.sample-review.json`。测试只用合成数据。推送前跑 `npm run check:privacy` 与 `npm run check:samples`。设备序列号写「见 `adb devices`」，不要写进文档/代码/提交。
5. **不要重写架构**：现有 React + 单文件 Python + 现有布局/主题/同步模型是逐步演化出来的；改数据字段时必须前后端同一口径并补 API 测试（见 §4）。
6. **医学/内容安全**：孕周参考值、换量法说明、红旗信号等有明确口径和免责声明（如「参考值 ±15% 内属正常，偏大偏小以 B 超估重为准」），不要为了省空间删掉，只能迁移位置或精简措辞。
7. **响应式与无障碍是硬要求**：单一 `h1`、弹层焦点陷阱 + Esc、减弱动态效果（`prefers-reduced-motion`）、触控目标（尽量 ≥32–36px）；目标环境是 **Chromium 83 / WebView 83**。

---

## 3. 目录与关键文件

```
src/
  App.tsx               hash 路由分发、登录/游客/建档门禁、主题与品牌应用
  main.tsx              入口：导入样式、首屏缓存预涂（主题/品牌）
  pages/                页面组件（Home、HomeBaby、FuncCenter、Me、Log、Timeline、Pick、
                        Meal、Birth、Nb、Growth、Story、Name、Coop、Setup、Login、Tour 等）
  data/
    store.ts            AppState、initStore、读写、布局/主题/品牌/recent、事件 CRUD
    sync.ts             /api/state 拉取与推送（pullRemote/pushRemote/mergeEvents）
    auth.ts             token、登录/注册/登出、401 回调
    api.ts / db.ts      接口地址/线路、IndexedDB 封装
    seed.ts             档案默认值
  lib/                  纯函数（多数有 *.test.ts）
    layout/core.ts      45 模块 / 11 分组 / 导航候选 14 / cleanNav / mergeUi
    layout/recent.ts    最近使用模块映射
    theme/core.ts       主题清洗、对比度、预设、墓碑、合并
    brand/core.ts       品牌名称/图标清洗（本机）
    home/phase.ts       孕期/产褥期/婴儿期判定
    babydev.ts          4–40 周参考值、量法（20→21 周换尺子）
    pick/buy.ts         选品价格/自选采购
    story/              每日故事库（tales/）
    birth/ growth/ nb/ meal/ name/ ...  各阶段业务规则
  ui/
    components.tsx      Sidebar、TabBar（读 layout.nav 动态等分）、Ring、Sheet 等
    layout-sheet.tsx    「我的 → 界面与入口」完整配置弹层（布局 + 底部导航）
    theme-sheet.tsx     主题与背景配置弹层
    brand-sheet.tsx     名称与图标配置弹层
    toast.tsx / hold-button.tsx / swipe-row.tsx / stepper.tsx /
    use-sortable-drag.ts / baby-bar.tsx / guest.tsx / icons.tsx / brand.tsx
  styles/                app.css（主）、babynow.css（孕期首屏）、theme.css、tokens.css、
                        account.css、birth.css、fee.css、nb.css、news.css、preview.css、story.css、tour.css
deploy/
  server.py             后端（标准库单文件，含账号/权限/状态合并/文件/归档/资讯等）
  push-www.sh           手机端静态站原子切换（带文件缺失、assets 嵌套反向校验）
  replace-server.sh     替换手机 chroot 内 server.py 并 py_compile 语法检查
  restart-workbench.sh  重启服务并自检 healthz / 静态图 / CORS ACAO 回显
  workers/ www/ caddy-work.snippet  过渡入口与站点配置
scripts/                验收脚本（每个对应一次真实故障）+ 构建期脚本
  boot-loader.mjs / prune-assets.mjs / ship-cf.mjs
  compat-lint.mjs       兼容闸门
  check-privacy.mjs / sample-review.mjs
  lib/gate.mjs          E2E 的 passGate：跳过登录/介绍/建档门禁
docs/                   已有：10-newborn-feeding-module.md、security-audit-2026-12-12.md
.workbuddy/memory/      每日工作记忆（已 gitignore；接手前必读最近 3 天）
.private/               真实运维数据/日志（已 gitignore，永不入库）
```

**主要路由**（`src/App.tsx`，hash 路由）：`/` 首页、`/log` 记录、`/timeline` 时间轴、`/func` 功能中心、`/knowledge` 知识库、`/birth*`、`/nb*`、`/meal*`、`/growth*`、`/pick`、`/story*`、`/name`、`/coop`、`/metrics`、`/news`、`/me`、`/setup`、`/login`、`/tour`、`/trash`、`/report` 等。查询串（`?k=`、`?node=`）在 `qs` 里单独传给页面。

---

## 4. 数据模型与同步（改字段前必读）

- **账号与权限**：`deploy/server.py` 提供 `owner / member / viewer` 三种角色。`viewer`（只读成员）服务端写接口统一 403；前端 `canWrite()/blockWrite()` 拦截，`ReadOnlyBar` 提示；只读成员可改自己的布局/主题但**只落本机不推送**。房主/成员权限切换走 `POST /api/household/member-role`。
- **登录与令牌**：无公开注册；口令 PBKDF2（260k 轮，旧 120k 登录后升级）；`/api/auth/*` 管登录/注册/资料/改密；游客仍可看介绍页与只读浏览，写操作被 `WriteGate` 拦下。
- **状态同步**：`/api/state` GET 拉全量，POST 推送（防抖）；服务端按事件 `id + updatedAt` 取新合并，删除是墓碑（`deletedAt`，进回收站可恢复/彻底删）。`replace=true` 用于整份替换。离线无后端 → `local` 模式，功能可用。
- **预览日期**：`localStorage['nd_preview_date']` 覆写「今天」，仅本机、不进同步/备份；写真实记录用 `realToday`。
- **`ui` 布局文档**：`UiDoc { family?: LayoutFamilyScope; users?: Record<name, LayoutUserScope> }`。
  - 模块常量：`LAYOUT_MODULES` 45 项 / `LAYOUT_GROUPS` 11 组（work + daily + 9 组）；work 4 项锁定（home `/`、timeline `/timeline`、func `/func`、me `/me`）；`daily` 组含 log `/log`、knowledge `/knowledge`；可配置 35 项 + 固定 6 项。
  - 排序：`REORDER_GROUPS` 默认 `daily,birth,nb,meal,growth,pick,story,name,coop,extra`；个人 `groups` 覆盖家庭；未调分组时首页维持阶段默认序（`arrangeHome`），调过分组后首页「更多功能」跟随分组序（`arrangeByGroup`）；恢复默认清空自选组序。
  - 底部导航：`NAV_CATALOG` 14 项（5 主栏目 home/timeline/func/knowledge/me + 9 阶段工具 log/birth/nb/meal/growth/pick/story/name/coop）；`NAV_DEFAULT = ['home','timeline','func','me']`；`NAV_MIN=2`、`NAV_MAX=5`；`cleanNav` 去重保序截 5，少于 2 或同时缺少 func/me 返回 undefined（回落默认/上级）；解析优先级：个人 `user.nav` > 家庭 `family.nav` > 默认四格。
  - 改字段时必须同步修改：`src/lib/layout/core.ts`（类型/清洗/合并）、`src/data/store.ts`（setter/提交/推同步）、`deploy/server.py`（`NAV_IDS`、`_clean_layout_scope`、`_merge_ui` 白名单与合并），并补 `scripts/layout-api-check.mjs` / `nav-custom-check.mjs` / `layout-check.mjs` 对应断言。**服务端白名单没有的字段会被静默丢弃**。
- **主题**：`ThemeDoc { users: Record<name, ThemeScope> }`，**按账号同步**。`updatedAt/by` 参与合并；恢复默认写「带时间戳的空墓碑」；不传 theme 的推送不改动既有主题。限制：7 背景预设 + 7 主色预设 + 自定义色（正文对比度 ≥7、主色对白/底均 ≥4.5）；背景图仅 `data:image/(jpeg|png|webp);base64` 且 ≤ 900000 字符；`scrim` 0–80、`blur` 0–16。`store.ts` 用 `dirtyThemeUser` 按账号记录待推主题，`pushState` 统一自动/手动/整份替换三条推送路径并校验 `sessionToken`；`pushRemote` 在序列化前用 `themeForAccount` **只保留当前账号条目**（含墓碑，`_local` 不出站），`needsThemePush` 只比当前账号时间戳，避免本机其他账号的新时间戳触发回推。`GET /api/state` 只回调用者自己那份主题。服务端 `_clean_theme_scope` / `_merge_theme` 同口径。viewer 只落本机。
- **名称与图标（brand）**：**只存本机**（`kv key='brand'`，`BrandDoc { users }`），不推云端、不在 `/api/state`。名称上限 12 字、图标为裁切白底 JPEG data URL ≤240000 字符。`localStorage['nd_brand_cache']` 只做首屏预涂。`applyBrand` 更新标题/侧栏/登录页/介绍页/骨架。
- **最近使用（recent）**：`kv key='recent'`，按账号记在本机（`最近入口 + 是否优先`），不推送、不影响家庭布局。
- **选品**：内置条目勾选事件 `pick`，价格挂在原事件 payload（取消已备删除进回收站，带价取消提示可撤销）；自选条目为事件类型 `pick_custom`（一条自选 = 一条事件，可编辑/删除/记价/标记已备）。相关纯函数在 `src/lib/pick/buy.ts`，表单在 `src/pages/PickForms.tsx`。
- **后端接口**（`deploy/server.py`）：GET `/healthz`、`/api/link/probe`、`/api/auth/status|me`、`/api/household`、`/api/backup/status`、`/api/cloud/status`、`/api/regcodes`、`/api/state`、`/api/news`、`/api/stories`、`/api/files/list|/<...>`；POST `/api/auth/register|login|logout|profile|password`、`/api/household/rotate|rename|member-role`、`/api/regcodes/new|set`、`/api/state`、`/api/news/ingest`、`/api/stories/ingest|refresh`、`/api/backup/run`、`/api/cloud/import|sync`、`/api/files/put|del`。运行数据在 `deploy/data/`（本地）或手机 chroot 内，已 gitignore。
- **E2E 自起服务**：`layout-api-check`、`nav-custom-check`、`theme-api-check`、`theme-sync-check`、`role-api-check`、`auth-api-check`、`security-audit` 等会自起临时端口（88xx）与临时数据目录，不碰真实数据；UI 类脚本（`babynow-check`、`layout-check`、`a11y-check`、`motion-check`、`look-check`、`recent-check` 等）需要 `npm run dev` 在 5199 端口运行，并通过 `scripts/lib/gate.mjs` 的 `passGate` 跳过登录/介绍/建档流程。

---

## 5. 核心界面要点（容易踩到的钩子）

- **首页三期**：`Home.tsx` 按 `homePhase` 分孕期 / 产褥期 / 婴儿期三套首屏。孕期首屏在 `HomeBaby.tsx` 的 `PregnancyHero`（一张 `.hero--preg` 卡，`.preg__today` + `.preg__week`），桌面 ≥1180 左右两栏、900–1179 上下堆叠、手机 ≤899 走紧凑重排（`babynow.css` 末尾 `@media (max-width: 899px)`）。
- **E2E 依赖的孕期卡钩子**：`[data-babynow]`、`[data-baby-len]`、`[data-baby-weight]`、`[data-baby-all]`、`[data-baby-row]`、`.babynow__hero .iart svg`（`babynow-check` 要求插图 50–66px，目前 52）、`.bstat__u`（量法文字）、`.bblk__p`（两条正文）、`.bbar__fill`（两条比例条）、`.babynow__switch`（第 20 周换量法提示）、`.babynow__around`、`.babynow__week`。改版时优先保留这些钩子与断言，或同步更新脚本并说明原因。
- **底部导航与功能中心**：`components.tsx` 的 `TabBar` 读 `useLayout().nav`，指示块宽 `100/n`、`translateX(idx*100%)`；默认四格。`/func` 是新「功能中心」（45 项、分组、搜索、空态、最近使用），替代原底部单页。配置入口：我的 → 界面与入口（`layout-sheet.tsx`），槽位支持 ↑↓、移除、长按 `⋮⋮` 拖动。
- **布局编辑的测试断言**依赖 `data-layout-open`、`data-layout-count`、`data-nav-*`、`data-babybar-*` 等属性，`layout-sheet` 与 `nav-slot` 类名分离（避免旧选择器误选）。改样式时注意 `layout-check` / `layout-drag-check` / `layout-search-check` / `recent-check` / `nb-meal-check` 对行数、组数、索引的断言。
- **弹层与动效**：`Sheet` 支持拖动关闭（速度判定）、聚焦陷阱、Esc；动效统一尊重 `prefers-reduced-motion`（`motion-check` 会验证减弱动态时过渡消失）。`toast.tsx` 是保存后的轻提示（含撤销），测试里 `clearToast()` 要等它自己退场，不要直接 `remove()`。
- **无障碍**：每页一个 `h1`（`a11y-check` 38 项）。弹层打开焦点进入、Tab 不逃逸、Esc 关闭、焦点归还触发按钮。

---

## 6. 高频命令（Windows + Git Bash 环境）

```bash
# 类型 / 单测 / 兼容闸门（最常用三件套）
./node_modules/.bin/tsc --noEmit
npm test                      # vitest run：当前 45 files / 676 tests
npm run lint:compat           # Chromium 83 闸门；当前 192 files，0 错 0 提示

# 本地开发（127.0.0.1:5199）
npm run dev                   # 建议后台运行，然后轮询 curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5199/
# 单页 E2E（需要 dev 在跑）
node scripts/babynow-check.mjs
node scripts/layout-check.mjs
node scripts/layout-drag-check.mjs
node scripts/layout-search-check.mjs
node scripts/recent-check.mjs
node scripts/a11y-check.mjs
node scripts/motion-check.mjs
node scripts/look-check.mjs     # 只截图，无断言；产物在 shots/（gitignore）
# 自起临时服务端（先 npm run build）
node scripts/layout-api-check.mjs
node scripts/nav-custom-check.mjs
node scripts/theme-api-check.mjs
node scripts/theme-sync-check.mjs
node scripts/role-api-check.mjs
npm run check:security
# 构建
npm run build                 # tsc + vite build + boot-loader + prune-assets
```

**环境与踩坑（都是踩过的）**
- Bash 的 heredoc 在含中文/单引号时容易 `unexpected EOF`：需要临时脚本时用 Write 工具写 `.tmp/xxx.mjs`（ESM；`require` 用 `.cjs`），再 `node `.tmp/xxx.mjs``，做完清理。`.tmp/` 已 gitignore。
- PowerShell 工具在部分环境的工作目录不是项目目录：执行项目命令统一用 Git Bash 并先 `cd` 到仓库根目录，或使用绝对路径。
- 后台 `npm run dev` 可能被宿主回收（约 2 分钟或更久）：E2E 前先 `curl` 探活；若失败，用轮询重启后连续跑完一组脚本，别让脚本跑到一半断连。
- `adb forward`、`adb push`、`git ls-remote` 等参数带 `:` 时在 Git Bash 里加 `MSYS_NO_PATHCONV=1`，否则路径会被转换坏（如 `tcp:18800`）。
- Chrome 路径写死为 `C:/Program Files/Google/Chrome/Application/chrome.exe`（E2E 均用 `puppeteer-core` 调它）。
- Vite 偶尔在根目录生成 `vite.config.ts.timestamp-*.mjs`（已被 gitignore，含本机路径）；推送前删掉，否则 `check:privacy` 会报本机路径。
- 截图/临时文件放 `shots/` 或 `.tmp/`（均已忽略），不要混进 git。
- 测试脚本的登录/注册口令都是合成 fixture（如 `Auth#2026x`、`Layout#2026x`、`Role#2026x`），不是真实凭据。

---

## 7. 测试与验收基线

当前基线（2026-12-18）：`tsc` 通过；`lint:compat` 193 文件 0/0；`vitest` 46 文件 687/687（新增 `src/data/sync.test.ts` 覆盖出站主题过滤）。常用 E2E：

| 脚本 | 关注点 |
| --- | --- |
| `babynow-check.mjs` | 孕期首屏：物品类比/身长/体重真实值、两条比例条、第 20 周换量法、37 行全孕周表、插图 50–66px、`.hero/.ring/.tile` 仍在 |
| `layout-check.mjs` | 布局配置：10 组/41 行（35 开关+6 固定）、搜索分组折叠、恢复默认、桌面侧栏 |
| `layout-drag-check.mjs` | 分组长按拖动排序、toast、手柄数/禁用数、刷新持久 |
| `layout-search-check.mjs` | 配置页搜索、过滤后排序、折叠/清空/恢复 |
| `layout-api-check.mjs` | 服务端 `ui` 白名单/合并：布局 + `nav` 清洗截断、时间戳、越权、只读成员 |
| `nav-custom-check.mjs` | 底栏 2–5 格、默认四格、候选 14、互斥约束、↑↓/拖动、恢复默认、个人/家庭同步、新设备继承、viewer 只落本机 |
| `theme-check.mjs` / `theme-sync-check.mjs` / `theme-api-check.mjs` | 主题预设/自定义对比度/背景图压缩上限/遮罩模糊/恢复默认；跨账号合并与墓碑；服务端白名单 |
| `brand-check.mjs` / `brand-sync-check.mjs` | 名称/图标配置与清洗；确认不入 `state`（只存本机） |
| `role-check.mjs` / `role-api-check.mjs` | 只读成员界面与服务端 403、权限切换 |
| `a11y-check.mjs` | 单一 h1、弹层焦点/键盘/Esc、焦点归还、各路由标题 |
| `motion-check.mjs` | 进度环落位、底栏指示块、按压/弹跳、减弱动态效果 |
| `look-check.mjs` | 视觉截图（home babynow、孕周表、费用、介绍页、桌面首页） |
| `live-check.mjs` | **线上**巡检 22 项（两个线上域名的登录/首页/孕期插图/身长/介绍页/开源链接/花费/无脚本错误） |
| `theme-api / nav-custom / layout-api` 等 | 自带临时服务（不依赖 5199 dev，但需要先 `npm run build` 生成 dist） |
| `check:privacy` / `check:samples` | 推送开源前必须跑；前者扫描 333 文件，当前 0 命中 |

> 说明：README 里的「570 项」是旧数字，以实际 `npm test` 输出（676）为准。测试脚本数量和断言随功能迭代更新，改动前先读脚本顶部的注释（每条断言多对应一次真实故障）。

---

## 8. 部署与上线流程

生产有三块：**Cloudflare Pages 静态站**、**自建服务器（手机 chroot 内 Python 服务）**、**手机本地静态站**（与线上同构建）。当前工作机已具备 wrangler OAuth 登录态与 adb 连接；不需要也不要把令牌写进仓库。

### 8.1 静态站（每次前端改动都要做）

```bash
npm run build
node scripts/ship-cf.mjs
# 使用已登录的 wrangler OAuth 上传（项目名固定 nurture-desk）
npx wrangler pages deploy dist --project-name=nurture-desk --branch=main
```

- `ship-cf.mjs` 会校验 `index.html` 引用都在、产物里带着 `.env.production` 的链路表、生成 `_headers`（`index.html no-store`，带哈希 assets 长缓存）；缺链路表会直接报错（否则线上「页面能开、登录一直失败」）。
- 当前 `CF_API_TOKEN`（旧的环境变量）已失效，不能调 purge API；Pages 部署走的是本机 wrangler OAuth。验证生效**看响应头 `Cache-Control: no-store` + 入口哈希/`md5`**，不要依赖 purge 成功。
- 如果本次改了 `public/` 下图片或 `public/tour/*.webp`，build 会带进 dist；`public/tour/` 与 `promo/` 多数不入库，但会随 dist 发布。

### 8.2 服务端（仅当改了 `deploy/server.py`）

```bash
# 设备序列号用 adb devices 查，不写死进文档；手机端脚本在 /sdcard
MSYS_NO_PATHCONV=1 adb -s $DEVICE push deploy/server.py /data/local/tmp/server.py.new
MSYS_NO_PATHCONV=1 adb -s $DEVICE shell su -c 'sh /sdcard/replace-server.sh'    # 输出 syntax-ok replace-ok
MSYS_NO_PATHCONV=1 adb -s $DEVICE shell su -c 'sh /sdcard/restart-workbench.sh'  # 看 healthz=200、webp=200、ACAO 回显
```

### 8.3 手机端静态站

```bash
MSYS_NO_PATHCONV=1 adb -s $DEVICE shell 'rm -rf /sdcard/wb-dist'
MSYS_NO_PATHCONV=1 adb -s $DEVICE push dist /sdcard/wb-dist
MSYS_NO_PATHCONV=1 adb -s $DEVICE shell su -c 'sh /sdcard/push-www.sh'
```

`push-www.sh` 会先整棵树复制到 `www.new`、校验无缺失、无 `assets/assets` 嵌套、有 `index-*.js` 与 `index.html`，再原子切换；失败会保留旧站。

### 8.4 上线后校验（必须）

```bash
# 主入口域名/父域从 README 或本机 .env.production 取（不入库）；上面 Pages 部署输出的预览地址也要比
md5sum dist/index.html
curl -s https://<SITE_PRIMARY_HOST>/ | md5sum          # 主入口（work.*）
curl -s https://<SITE_ENTRY_HOST>/ | md5sum            # 过渡入口（baobao.*，Pages 静态）
curl -s https://<最新的 pages.dev 预览地址>/ | md5sum
MSYS_NO_PATHCONV=1 adb -s $DEVICE forward tcp:18800 tcp:8800
curl -s http://127.0.0.1:18800/ | md5sum
node scripts/live-check.mjs        # 期望 22/22
```

五处 `index.html` md5 应一致；`bb.*` 是「正在选择线路…」probe 过渡页（无 assets、md5 不同属正常，不在比对范围）。`live-check` 覆盖 README 里写的两个线上域名。部署完再 `git commit`（或先 commit 再部署，保持改动可追溯），并把入口哈希、md5、`live-check` 结果写进当天 `.workbuddy/memory/YYYY-MM-DD.md`。

---

## 9. 已知边界、待办与雷区

1. **`CF_API_TOKEN` 失效**：只是不能通过 API purge 缓存；Pages 部署与线上核验照常。若要恢复自动 purge，需要用有 `Cache Purge` 权限的令牌更新手机环境变量（不要在仓库里放令牌）。
2. **介绍页预览图略旧**：`public/tour/01-home.webp` 仍是 2026-12-17 18:00 的截图（当时孕期卡刚合并，尚未做 12-18 手机端紧凑重排）。如需更新，运行 `npm run shots:tour`（会重拍 4 张，依赖 dev 服务），再 build + 部署全链路。
3. **README 自检数量 570 过时**：实际单测 676；不阻塞，但下次维护 README 时可顺手改。
4. **旧脚本 `scripts/coop-check.mjs`** 早于后期登录门禁/底部导航改版，尚未在最新代码上复核；在依赖它做回归前先看脚本顶部说明并实测。
5. **只读成员（viewer）**：所有设置改动只落本机不推送；不要「修」成推送，属于设计约定。
6. **品牌名称/图标与最近使用**：只存本机，不跨设备同步；主题则已跨账号同步（按 `updatedAt`，GET 只回自己的）。
7. **`ui`/`theme` 字段必须前后端同口径**：前端加字段忘记服务端白名单会静默丢失；服务端认的字段前端没传会被忽略。每次改完至少跑 `layout-api-check` + `theme-api-check` + 相关同步 E2E。
8. **`.workbuddy/` 与 `.private/` 已 gitignore**：不要把每日记忆或私有运维数据搬进 `docs/` 或提交。`docs/` 里只放可公开的设计/交接文档。
9. **测试环境隔离**：不要直接对 `deploy/data` 或手机真实数据目录跑写测试；UI/E2E 用 `scripts/lib/gate.mjs`、API 测试自建临时目录/端口。
10. **近期用户需求已全部完成并上线**（底部导航自定义、主题账号同步、手机孕期首屏紧凑）。没有遗留的当前任务；新接手后先向用户确认优先级，再做改动。

---

## 10. 接手第一天建议

1. 读本文件 + `.workbuddy/memory/2026-12-16.md`、`2026-12-17.md`、`2026-12-18.md`。
2. `git status`、`git log --oneline -10`，确认在 `main` 且工作区干净；`npm test`（45/676）、`npm run lint:compat`（0/0）跑通。
3. 需要看界面时：后台起 `npm run dev`，用 `node scripts/look-check.mjs` 或自写临时 puppeteer 脚本（390×844 / 1280×900）截图到 `shots/`，看是否有横向溢出/首屏高度问题。
4. 把用户的新需求拆成「调研数据 → 方案 → 实现 → 测试 → 部署校验 → 提交/记忆」闭环；上线后用 `live-check.mjs` 22/22 与四处 md5 验证。
5. 任何推送 GitHub 前先 `npm run check:privacy` + `npm run check:samples`，并确认没有把 `.env*`、设备号、账号 ID、本机绝对路径带入版本库。
