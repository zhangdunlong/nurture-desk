# 有声绘本 · 抓取

抓来的中文绘本，按页翻、每页带普通话朗读。与 `src/lib/story/tales/` 那 53 篇手写睡前故事是两套东西：

| | 手写睡前故事 | 有声绘本 |
|---|---|---|
| 正文 | 我们自己写的，风格统一 | 原站译自 African Storybook，不能改 |
| 长度 | 1–7 分钟 | 1–9 分钟，一页一句 |
| 音频 | 无，靠家长念 | 每页一段真人普通话 |
| 授权 | 无第三方权利 | **CC BY-NC 4.0，必须署名** |
| 更新 | 改代码、重新构建 | 手机每 12 小时自己抓一次 |

## 为什么是这个源

2026-12 把能想到的都试了一遍，结论是中文睡前故事**没有可用的公开 API**：

| 源 | 结果 |
|---|---|
| `storyweaver.org.in` | `/api/v1/*` 全 404；首页 body 渲染为空，puppeteer 也拿不到内容 |
| `api.bloomlibrary.org` | `/v1/books` 要 key，401 |
| `gutendex.com` | 手机和 PC 都超时 |
| `zh.wikisource.org` | 通，但搜「安徒生童話」前六条全是买卖合同纠纷判决书；能用的只有林紓那批文言旧译，念给孩子听不合适 |
| **`storybookscanada.ca/stories/zh/`** | **通，纯静态 HTML，正则就能拆，40 篇，每页配 mp3** |

所以选了最后一个。它的短板要说清楚：**40 篇、都是绘本**（一页一句，最短 36 字），当不了五分钟睡前故事，当「跟读 + 听」正合适。

## 授权与署名

- 文本与插画：**CC BY-NC 4.0**（<https://creativecommons.org/licenses/by-nc/4.0/>），源自 [African Storybook](https://africanstorybook.org/)
- 要求两件事：**署名** + **非商业**
- 抓取器把 `Written by` / `Illustrated by` / `Translated by` / `Read by` 四项都取下来存进 `credits`，
  详情页有独立的署名条（`.pic-credit`）。**改前端时不要把它挪进小字或折叠掉** —— 那等于没署名。
- 站点是本家庭自用、不收费，符合 NC；若将来对外收费或挂广告，这批内容必须撤下。

## 怎么跑

```bash
# 全量抓（40 篇，约 50 秒：串行取页面，篇间歇 0.6 秒，别把人家静态站按出毛病）
python tools/story/fetch.py

# 只抓几篇看效果
python tools/story/fetch.py --only 0087,0110 --dry

# 产物
tools/story/out/stories.json   # {format, generatedAt, source, stories[], stats}
```

只用标准库，PC 的 python 和手机 chroot 里的 `/usr/bin/python3`（3.10.12）都能直接跑。

## 手机上怎么自持

这一路**不经过 PC**，与资讯相反：

```
手机 chroot
  /opt/workbench/server.py              主服务（8800）
  /opt/workbench/tools/story/fetch.py   抓取器（随服务端一起部署）
  /opt/workbench/data/stories.json      抓下来的库
        │
        ├─ 启动后 90 秒跑第一次，之后每 WORKBENCH_STORY_HOURS（默认 12）小时一次
        └─ 也可以手动触发：POST /api/stories/refresh（要登录，后台线程跑，立即返回）
```

- 服务端用 `importlib` 从文件路径加载抓取器，不走 `sys.path`（它不是包，进了 path 反而会和别的同名模块打架）。
- **抓回 0 篇不覆盖旧库**：源站改版、或者手机那会儿没网，都会「抓取成功但为空」，这时候清库，用户第二天打开就是白页。
- 首次启动睡 90 秒再抓：手机开机自启那会儿网络栈还没就绪，立刻抓必然失败，然后要等十二小时。
- 接口：
  - `GET  /api/stories`         登录态；带 ETag；返回里带 `job.running` 给前端判断要不要轮询
  - `POST /api/stories/refresh` 登录态；后台线程抓，立即返回
  - `POST /api/stories/ingest`  `X-Story-Token` 鉴权；留给「在 PC 上改完规则直接推一版看效果」
  - 令牌首次启动生成在 `data/story_token.txt`，启动日志里会打一次

## 验收

```bash
python tools/story/fetch.py            # 产物应 40 篇 / 16557 字 / 420 段音频
node scripts/picture-live-check.mjs    # 起真 server.py + 真数据，27 项
node scripts/story-check.mjs           # 塞假库验版面，78 项
```

真机上另需确认三件事（本地跑不出来）：

1. 手机断网重启后，`[story]` 那三行日志有没有打出来（令牌、库内篇数、自动抓取已启动）；
2. 等 90 秒 + 一分钟，`data/stories.json` 有没有从 0 变成 40；
3. 页面上点一下「听」，能不能真的出声（音频直连原站，要联网）。

## 库不会变大的时候，界面怎么办

2026-12 有人问「故事就那几篇没有更新」。查下来的结论是：**抓取没坏，是源站就这么多**。

- `data/stories.json` 的 `generatedAt` 每天在刷新，`total` 一直是 40；
- 列表页自己写着 "40 stories"，`href="/stories/zh/NNNN/"` 去重正好 40 个，没有分页、没有 more 入口；
- 上游 `africanstorybook.org` 也没有中文可抓：`/?lang=zh`、`/api/*`、`/data/get/languages.php` 全是 404，几个 200 的只是首页壳（56 KB，里面没有 `href="/read/NNN"`）。

所以「更新」这件事只能落在展示上。`src/lib/story/daily.ts` 按日期轮换出三本（`pickDaily`）：

- **只由日期决定，不掺「讲没讲过」** —— 否则今晚讲完一本、标记一写，同一晚的推荐就换了，用户会以为界面在乱跳；讲过的用角标「今天讲过了」提示，换不换由人点「换一组」。
- **三本取自库的三等分处**（40 本 → 步长 13），长度和级别自然分散，不会三本都是 12 页。
- **相邻两天整组挪一格**，每本大约十三天轮到一次。
- 「换一组」只是 `skip+1`，存在 `nd_story_skip` 里，且只记当天 —— 第二天自动回到按日期的默认组。

要更多中文绘本，得换源，不是改抓取频率。

## 已知短板

- **音频要联网**：`<audio src>` 直指 `storybookscanada.ca`，没做本地缓存。420 段约十几兆，将来可以落盘到 `data/audio/` 由服务端代理。
- **只有 40 篇**，抓完就是抓完，源站不出新的就不会变多（这是源站上限，不是抓取频率问题，详见上一节）。
- 级别 1–5 是原站的分级，和我们自己的年龄段不是一回事，所以界面只写「一页一句 / 几句话 / 完整故事 / 长故事 / 长篇」，不硬套月龄。
