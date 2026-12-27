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
npm test              # 单元测试（776 项）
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

## 桌面应用（Windows / macOS / Linux）

除网页版外，同一份前端也能装成桌面应用（Electron 外壳，不重写任何业务）：
界面就是 `npm run build` 的 dist，装在固定来源 `app://nurture` 里，所以本地存储与 IndexedDB 持久可用；
`/api/*` 由主进程代理到服务器，**注册账号、登录、多设备同步与网页版走同一套接口**。

> **下载安装包**：[Releases](../../releases)（仓库主页右侧「Releases」）
> 每次推送 `v*` 标签，GitHub Actions 自动在三个桌面平台与 Android 上构建并作为 Release 资产发布：
>
> | 平台 | 产物 | 说明 |
> | --- | --- | --- |
> | Windows | `NurtureDesk-<版本>-win-setup-x64.exe` / `...-win-portable-x64.exe` | NSIS 安装版（可选目录）/ 免安装便携版 |
> | macOS | `NurtureDesk-<版本>-mac-x64.dmg` / `arm64.dmg` / `.zip` | Intel 与 Apple Silicon 各一份，未签名 |
> | Linux | `NurtureDesk-<版本>-linux-x86_64.AppImage` / `.deb` | x64 |
> | Android | `NurtureDesk-<版本>-android-universal.apk` | 通用 APK，Android 7.0+，自签名（见下节） |
>
> 安装包未做代码签名：Windows 首次运行可能被 SmartScreen 提示，macOS 首次打开可能被 Gatekeeper 拦截，
> 选择「更多信息 → 仍要运行」或「仍要打开」即可；介意的话可以按下方步骤自行构建。

**数据放哪儿、连哪台服务器**

- **本地优先**：断网也能用，记录先落本机；装了桌面版但没有服务器地址时就是纯本机模式，不写死任何域名。
- **内置线路**：构建前跑 `node scripts/desktop-config.mjs`，把当前机器的 `VITE_API_LANES` 与 `VITE_REPO_URL`
  写进 `desktop/runtime-config.json`（含真实域名，已在 `.gitignore` 里，不入库），随安装包作为资源分发。
- **自定义服务器**：应用菜单「应用 → 服务器设置…」（`Ctrl/Cmd + ,`）里填自己的服务端地址，保存后主界面立即重载；
  清空即回到内置线路或纯本机模式。配置与窗口状态存在用户数据目录（Windows `%APPDATA%\NurtureDesk`、
  macOS `~/Library/Application Support/NurtureDesk`、Linux `~/.config/NurtureDesk`），设置窗口里可一键打开。

**本地构建**

```bash
npm install
npm run desktop:dev        # 开发运行：生成配置 → 构建 dist → 启动 Electron
npm run desktop:pack       # 只打免解压目录（release/*-unpacked），快速自检
npm run desktop:dist:win   # 当前平台完整安装包（mac / linux 同理：desktop:dist:mac / desktop:dist:linux）
```

打包配置见 `electron-builder.yml`，发布工作流见 `.github/workflows/desktop-release.yml`：
从仓库 Variables 读取域名与线路（与 Pages 工作流同一批变量），各平台产物统一上传后再由一个 job 发布 Release。

---

## 手机端（Android）

同一份前端装进 Capacitor 外壳（系统 WebView）就是 Android 安装包（`capacitor.config.ts` + `android/`）：
界面仍是 `npm run build` 的 dist，从固定来源 `https://localhost` 加载，所以本地存储与 IndexedDB 持久可用；
**注册账号、登录、多设备同步与网页版走同一套接口**，断网时先记本机、联网后自动补传。

- **系统要求**：Android 7.0（API 24）及以上，系统 WebView 83 及以上（前端按 Chrome 83 编译）。
  一个通用 APK 包含 arm64-v8a / armeabi-v7a / x86_64。
- **安装**：从 Releases 下载 `NurtureDesk-<版本>-android-universal.apk`；自签名、未上架应用商店，
  首次安装需在系统设置里允许「安装未知应用」。升级必须用同一把签名密钥覆盖安装，换钥匙只能先卸载（会清掉本机未同步的数据，先同步）。
- **连哪台服务器**：默认用打包进 APK 的内置线路（同网页版 `VITE_API_LANES`：直连 + 隧道）。
  自建服务端可在「我的 → 服务器设置」，或登录页 / 建档页底部的「服务器设置」里填自己的地址（http/https 均可，支持局域网）。
- **跨域**：手机壳里的请求由原生 HTTP 栈发出（`CapacitorHttp`），不走 WebView 的跨域检查 ——
  **服务端不需要为手机端额外配置 `WORKBENCH_ALLOW_ORIGIN`**。

**本地构建**

```bash
npm run android:dist   # 构建网页 → 同步进 android/ → 产出 release/NurtureDesk-<版本>-android-universal.apk
npm run android:apk    # 复用已有 dist 只打包
npm run android:sync   # 只做 capacitor sync
```

需要 JDK 21、Android SDK（platform 34、build-tools 34.0.0）；默认用 `android/gradlew`，
可用 `ANDROID_HOME` / `ANDROID_SDK_ROOT`、`ND_ANDROID_GRADLE`、`ND_ANDROID_GRADLE_ARGS` 覆盖。
调试包：`ND_ANDROID_VARIANT=debug npm run android:apk`（产物在 `.tmp/`，可连 WebView 远程调试）。

**发布签名**

- 本地首次发布构建若没配密钥，会在 `.private/android/` 生成 `release.keystore` 与 `keystore.properties`
  （不入库；丢了就无法覆盖升级）；也可用 `android/keystore.properties` 或环境变量
  `ND_ANDROID_KEYSTORE`、`ND_ANDROID_KEYSTORE_PASS`、`ND_ANDROID_KEY_ALIAS`、`ND_ANDROID_KEY_PASS` 指定。
- CI 从仓库 Secrets 读取：`ANDROID_KEYSTORE_B64`（keystore 的 base64）、`ANDROID_KEYSTORE_PASS`、
  `ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASS`；没配时工作流会用临时密钥出包并给出警告（与其它版本不能互相覆盖）。

---

## 应用内自动检测更新

Android 与桌面安装包内置了版本检查（网页版不需要，跟随站点发布即可）。逻辑在 `src/data/app-update.ts`，
界面在 `src/ui/app-update.tsx`，当前版本取自 `package.json` 的 `version`（构建期注入 `__APP_VERSION__`）。

- **检查**：启动后与每次回到前台时自动查询 GitHub 最新正式发布（`releases/latest`），
  按数字逐段与当前版本比较；结果缓存 6 小时（`localStorage` 的 `nd_update_cache`），同版本被「先不更新」后不再弹提示条。
  也可在「我的 → 应用更新 → 检查更新」手动触发（不受节流限制，弹层里列更新说明）。
- **限流兜底**：GitHub 开放接口对未登录请求按出口 IP 限流（共享网络常会 403）。此时 App 自动改读
  GitHub 网页版发布信息（`releases.atom` + `releases/expanded_assets/<tag>`）；浏览器跨域读不到，
  由 Android 原生插件 `AppUpdate.httpText` / 桌面主进程 `nd:fetch-text` 代取（只放行 `github.com`、`api.github.com`）。
- **Android 一键升级**：点「立即下载并安装」→ 原生插件用系统 `DownloadManager` 下载 Release 里的
  `*.apk`（优先文件名含 `universal` 的资产）→ 完成后通过 `FileProvider` 拉起系统安装器覆盖升级。
  Android 8.0+ 需先允许本应用「安装未知应用」：首次点安装会跳到系统设置页，返回应用后自动接着下载
  （待装任务落盘 30 分钟，Activity 被系统重建也能续上）；同一发布签名，数据不丢。
- **桌面端**：点「前往下载新版本」由主进程用系统浏览器打开发布页；下载对应系统的安装包覆盖安装即可。
- **前提**：仓库地址取构建期 `VITE_REPO_URL`（桌面壳回退主进程设置里的 `repo`）；没配仓库地址的包装出来后
  此项显示「不支持」。新版本必须发布为 GitHub Release（非草稿 / 非预发布），版本号写在 tag 上（如 `v0.2.1`）。

单元测试：`npx vitest run src/data/app-update.test.ts`（版本比较、资产挑选、网页版备用通道解析）。

---

## 故事朗读与声音训练

每篇睡前故事在详情页都有一条朗读控制条：逐段念（每段 ≤ 60 字），当前段高亮，支持 0.8 / 1 / 1.2 / 1.5 倍速与暂停、重试、再听一遍。
入口：故事详情页控制条上的声音名字，或「我的 → 故事朗读 → 朗读声音」（`#/story/voice`）。
朗读只负责「念」，**不会**写入「讲过了」记录。

三种声音，按开箱程度排序：

| 档位 | 做什么 | 依赖 | 局限 |
|---|---|---|---|
| 系统朗读 | 手机走 Android 原生 `TextToSpeech`（`StoryTtsPlugin`），桌面/网页走 Web Speech | 无 | 音色听系统；手机需系统里启用中文 TTS 引擎 |
| 我的音色 · 本机转换 | 读一遍示范稿（或选音频文件），本机估音色画像（平均基频、前两个共振峰几何均值、频谱质心）→ Android 上系统朗读逐段导出 WAV，再由本机 DSP 改音高 / 共振峰 / 明亮度 / 语速后播放；网页与桌面只调音高近似 | 无 | 只改统计特征、不是克隆；网页/桌面不改音色 |
| 我的声音 · 声音克隆 | 把示范录音提交给你自己配置的声音服务登记，故事按段合成并提前预取下一段 | 自建服务（`tools/voice/`） | 需要自己搭服务；第一段要等合成 |

- **「我的音色」为什么要本机 DSP 再改一遍**：实测部分机型的系统 TTS 导出（如 ColorOS / 讯飞引擎）**不认 rate / pitch 参数**，
  还按文本缓存同一段音频（同一文本换参数字节数完全一样）。所以导出固定 `rate=1, pitch=1`：音高由转换按「画像 f0 ÷ 导出实测 f0」改，
  语速也交给本机 DSP 做 WSOLA 时间伸缩（只改时长、音高与共振峰不动），避免两处叠加。
- **纯函数与数据层**：`src/lib/story/speech.ts`（基频估计算法、音高映射、设置收敛；单测 `speech.test.ts`）、
  `src/lib/story/timbre.ts`（音色画像估计：自相关基频、真包络共振峰、频谱质心；转换：WSOLA+重采样改音高、
  包络变形改共振峰、800Hz 搁架改明亮度、WSOLA 改语速；单测 `timbre.test.ts`）、
  `src/data/voice.ts`（原生插件桥、录音、克隆服务调用）、`src/ui/story-reader.tsx`（`useStoryReader` 与 `StoryReadBar`）、
  `src/pages/StoryVoice.tsx`（声音训练页）。设置只存本机 `localStorage['nd_voice_v1']`，**不随家庭账号同步**。
- **Android 原生**：`StoryTtsPlugin.java`（系统 TTS `speak` / `synthesizeToFile` 逐段完成回调）、`VoiceRecorderPlugin.java`
  （`MediaRecorder` 录 m4a/AAC 16k，录完读成 base64 即删临时文件）。Manifest 需要 `RECORD_AUDIO` 权限与 Android 11+ 的
  `TTS_SERVICE` 包可见性声明。
- **声音克隆服务**：仓库自带单文件参考实现 `tools/voice/voice_server.py`（默认 `mock` 引擎可先验证整条链路，
  `--engine cosyvoice2` 接 CosyVoice2 零样本），协议是 `/health`、`POST /voices`、`POST /tts`、`DELETE /voices/<id>`，
  Bearer 令牌保护。细节、启动命令与 CosyVoice2 准备见 `tools/voice/README.md`。
- **网络限制**：网页版部署在 HTTPS 时，站点 CSP 的 `connect-src` 只放行 `'self' https:`，浏览器会拦下对局域网
  `http://` 克隆服务的请求；安卓 App（从 APK 加载，不受该 CSP 约束）与桌面端不受影响，或给服务套 HTTPS 反代。
- **隐私**：录音、音色画像、克隆声音编号与访问令牌只在本机；离线分析与本机音色转换完全本地完成，只有用户主动使用声音克隆时，
  录音才会发到用户自己填写的服务地址。

回归：`npx vitest run src/lib/story/timbre.test.ts`（画像估计与转换链）；`node scripts/voice-check.mjs`（页面级，需先
`npm run preview`，覆盖三档声音切换、训练、试听、0.8× 语速下导出仍固定 rate=1/pitch=1 等 64 项）。
声音服务的协议自测：`python tools/voice/test_voice_server.py`（只用标准库）。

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
android/                 Capacitor Android 工程（图标、启动图、签名配置读取）
desktop/                 Electron 桌面外壳（主进程、本地协议、多线路代理、设置窗）
deploy/
  server.py              后端（标准库，单文件）
  photostore.py          照片存取（路径校验在内）
  cloudbridge.py         WebDAV 归档
  workers/               CDN 边缘的过渡页（探测网络后跳转）
scripts/                 验收脚本（每条都对应一次真实故障）
tools/                   资讯采集、绘本抓取、声音克隆参考服务（voice/）等离线工具
docs/                    设计与审计文档
```

---

## 隐私

- 记录默认只存在你自己的服务器上；只有你自己开启云盘备份，归档才会传到**你自己的**云盘。
- 没有第三方统计、没有广告、没有埋点 SDK。
- 资讯与绘本模块会主动去外部站点抓取公开内容，这是唯一的外部请求来源，可以关掉。
- 朗读声音的设置（声线画像、克隆声音编号、服务令牌）只存本机；只有你主动使用「声音克隆」时，示范录音才会提交给你自己配置的声音服务地址。
- 口令用 PBKDF2（260k 轮）加盐存储；老版本（120k）的哈希在登录成功后自动升级，用户无感。

---

## 许可

MIT
