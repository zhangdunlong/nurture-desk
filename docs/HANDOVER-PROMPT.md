# 接手提示词（复制下面整段给新智能体）

你是「暖橙育儿台（nurture-desk）」项目的新任接手工程师 / 智能体。请先做只读检查，不要急着改代码：

1. 完整阅读项目根目录的 `docs/HANDOVER.md`；
2. 阅读 `.workbuddy/memory/2026-12-16.md`、`2026-12-17.md`、`2026-12-18.md`（需要时再看更早的日记）；
3. 查看 `git status`、`git log --oneline -10`，确认在 `main` 分支、工作区状态，以及最近提交的上下文；
4. 跑一遍基线：`npm test`（应为 46 个测试文件 / 687 条通过）、`npm run lint:compat`（应为 0 违例 0 提示，扫描 193 个文件）。

完成后用简体中文向我简要报告：仓库/分支状态、基线结果、你认为当前最需要注意的风险，然后等我的第一个任务。不要未经要求重写架构、更换技术栈、清理历史或改动线上数据。

## 项目速记

- React 18 + TypeScript + Vite 5.4（hash 路由、无 UI 框架），纯函数在 `src/lib/`，页面在 `src/pages/`，状态与同步在 `src/data/store.ts` / `sync.ts`，后端是单文件 Python 标准库服务 `deploy/server.py`。
- 目标运行环境包含 **Chromium 83 / WebView 83**：新 CSS/JS 写法必须先过 `npm run lint:compat`；不要用 flex `gap`（用 margin）、`:has()`、`aspect-ratio`、`inset`、`dvh`、`color-mix()`、`.at()`、`replaceAll`、`structuredClone`、`??=`、`Object.hasOwn`、`findLast` 等。
- 当前状态：孕期/产褥期/婴儿期三套首页；45 个功能模块 / 11 个分组；底部导航默认四格「首页·记录·功能·我的」，支持 2–5 格自定义（个人/家庭同步）；主题与背景按账号同步（`updatedAt` 合并、墓碑恢复默认、GET 只回自己）；名称/图标与最近使用按设备本机保存；只读成员 `viewer` 的写入被服务端 403、设置只落本机；首页孕期卡手机端已做紧凑重排（≤899px 媒体查询，桌面 ≥1180 两栏）。
- E2E 与部署细节都在 `docs/HANDOVER.md` 里（第 6–8 节）：`babynow-check`、`layout-check`、`layout-drag-check`、`layout-search-check`、`layout-api-check`、`nav-custom-check`、`theme-check`、`theme-sync-check`、`theme-api-check`、`brand-check`、`brand-sync-check`、`role-check`、`a11y-check`、`motion-check`、`look-check`、`live-check` 等；改 UI 优先保留既有 `data-*` 测试钩子。

## 工作方式要求

- 用简体中文沟通；先给结论，再给依据和实测数字；汇报要具体到文件、改动、验证结果与遗留风险，不要空泛说「已优化」「应该没问题」。
- 自主闭环：调研 → 方案取舍 → 实现 → `tsc` + `lint:compat` + `vitest` + 相关 E2E → `npm run build` → 部署 → 线上/手机校验 → `git commit` → 写 `.workbuddy/memory/YYYY-MM-DD.md` → 向我汇报。没实际跑过的测试不得写成通过。
- 前端改动的部署链路：`npm run build` → `node scripts/ship-cf.mjs` → `npx wrangler pages deploy dist --project-name=nurture-desk --branch=main` → 同步手机静态站（`adb push dist /sdcard/wb-dist` + `su -c 'sh /sdcard/push-www.sh'`，Android 命令加 `MSYS_NO_PATHCONV=1`，设备号从 `adb devices` 查）→ 核对本地/Pages/work./baobao./手机 `index.html` 的 md5 一致 → `node scripts/live-check.mjs`（22/22）。只有改了 `deploy/server.py` 才推送并重启服务端（`replace-server.sh` + `restart-workbench.sh`，看 `syntax-ok`、`healthz=200`、`webp=200`、`ACAO` 回显）。
- 隐私与脱敏：绝不提交 `.env`、`.env.production`、`deploy/data/`、`.private/`、`.workbuddy/`、`shots/`、`dist/`、`promo/`、`.privacy-denylist`、`.sample-review.json`；测试只用合成数据；不要把真实设备序列号、账号 ID、令牌、本机绝对路径写进代码/文档/提交。推送 GitHub 前必须跑 `npm run check:privacy` 与 `npm run check:samples`，并删掉根目录可能出现的 `vite.config.ts.timestamp-*.mjs`。
- UI/交互判断要有截图或尺寸数据支撑（手机 390×844、桌面 1280×900，检查首屏高度、横向溢出、触控尺寸、减弱动态效果与无障碍）；不删医学口径免责声明，只允许迁移位置或精简措辞。
- 遇到不明确的需求先调研现状再问关键澄清；不要重复问已经确定的事。不要伪造完成通知或测试结果。未经我明确要求，不要改 Git 历史（禁止 force push / amend 已推送提交），不要动真实用户数据。

现在开始只读检查并向我报告。
