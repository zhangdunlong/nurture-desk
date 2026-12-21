# 母婴资讯采集

给「暖橙育儿台」的资讯模块供数据。**主路径在手机上**（2026-12-21 起）：服务端 `deploy/server.py` 每 8 小时在进程内调一次 `collector.py`，抓完直接写手机的 `data/news.json`，不需要 PC 开机。

PC 端保留为备用通道：改完过滤规则后可以在这台电脑上跑 `run.cmd`，把结果推到服务端 `/api/news/ingest`（全量覆盖）。

```
tools/news/
├── sources.py        信源清单（加源/改源只动这个文件）
├── rule.py           关键词闸门与分类
├── collector.py      抓取 → 解析 → 过滤 → 聚簇 → 打分 → 滚动库
├── run.py            电脑端入口：采集 + 推送（备用）
├── push.py           单独推送 out/news.json（备用）
├── run.cmd           Windows 入口（给任务计划调用，备用）
├── setup-task.ps1    注册/删除计划任务（备用）
├── config.json       推送地址与令牌（只走 PC 推送时才需要，需自己建，见下）
└── out/
    ├── news.json     电脑端采集结果（手机端用服务端自己的 data/news.json 当旧库种子）
    └── run.log       每次运行的记录
```

## 手机端怎么跑（主路径）

| 项 | 说明 |
| --- | --- |
| 部署位置 | `/data/local/droidvm/rootfs/opt/workbench/tools/news/`（随 `deploy/` 一起推） |
| 自动周期 | 服务端启动 120 秒后抓第一次，之后每 `WORKBENCH_NEWS_HOURS` 小时一次，默认 **8** |
| 手动触发 | 页面右上角「重新抓取」→ `POST /api/news/refresh`（需登录，只读成员 403）；后台线程立即跑，接口马上返回 |
| 状态查询 | `GET /api/news` 的响应里带 `job: {running, startedAt, lastError, lastAt, lastTotal}`，前端据此轮询 |
| 旧库来源 | `collector.run(seed_items=…)` 由服务端传入当前 `data/news.json` 的 `items`（保留 `firstSeenAt`，并按当前规则重判），不读工具目录的 `out/news.json` |
| 实测 | 12 个源并发抓取约 770 条原始 → 6 条事件，耗时约 16 秒（手机 chroot Python 3.10） |
| 失败保护 | 抓回 0 条不写盘，旧库原样保留；单次异常只记进 `job.lastError`，不影响下一次周期 |

改动规则后把 `collector.py` / `rule.py` / `sources.py` 重新推到手机，再重启服务端或点一次「重新抓取」即可生效，不用等下一个 8 小时周期。

## 电脑端备用通道

### 1. 拿推送令牌

服务端第一次启动时会把令牌落在 `data/news_token.txt`（日志里只打前四位）：

```bash
adb -s "$ADB_SERIAL" shell "su -c 'cat /data/local/droidvm/rootfs/opt/workbench/data/news_token.txt'"
```

### 2. 建 config.json

```json
{
  "baseUrl": "https://app.example.com",
  "token": "上一步拿到的那串"
}
```

### 3. 注册计划任务（可选）

```powershell
powershell -ExecutionPolicy Bypass -File tools\news\setup-task.ps1
```

默认每天 **07:10** 和 **19:10** 各跑一次。删除：

```powershell
powershell -ExecutionPolicy Bypass -File tools\news\setup-task.ps1 -Remove
```

不注册也没关系 —— 手机自己会抓。

### 4. 手动跑一次

```bat
cd tools\news
run.cmd
```

看到 `推送成功：N 条` 就说明备用通道也通了。日志在 `out/run.log`。

## 为什么信源这么少

这是实测结论，不是没找过：

| 候选 | 结果 |
| --- | --- |
| WHO 中文/英文 RSS | 404；英文 news feed 停在 2020 年 |
| 人民网健康 RSS | 返回 200 但内容是 2025-06 的静态存档，不更新 |
| 新华网健康 RSS | 无 pubDate，且是历史存档 |
| 中新网健康频道 | 频道本身 2026-03 起停更 |
| 育儿网 / 摇篮网 / 人民网亲子 / 太平洋亲子 / 央视网健康 / 医学界儿科 | TLS 握手失败或直接拒连 |
| 宝宝树 | 纯 JS 渲染，静态抓不到 |
| 国家卫健委 / 药监局 | 412（WAF 拦截非浏览器 UA） |
| RSSHub 公共实例 | 403（Cloudflare 挑战） |
| Google News RSS | 能抓到，但链接被混淆成 `news.google.com/rss/articles/CBMi...`，需要调私有 API 才能还原原文；而且国内打不开 |
| 微信公众号（丁香妈妈、drpei 等） | 没有公开接口，只能自建 wechat2rss，成本远大于收益 |

所以最后能稳定更新的就 12 个：健康报、联合国新闻、美国 CDC、中国妇女报、中新网五个频道、新浪育儿两个频道。**日均产出 8–15 条**，对一个家庭自用的站是够的。

要加源，直接在 `sources.py` 里追加一条，`collector.py` 不用改。

## 三个设计取舍

**1. 不做摘要改写。** 没有 LLM 参与。原媒体给了 `description` 就用，没给就空着。这个站的底线是不编造，资讯模块也一样。

**2. 抓不到不清空线上数据。** 某次运行如果一条都没采到 / 没留下，服务端跳过写盘，页面继续显示上次的内容。避免某个源临时改版就把整个资讯页刷空。

**3. 关键词闸门宁可错杀。** 标题必须命中「核心词」（孕/婴/母乳/疫苗/辅食…），或者同时命中「宽词」+「语境词」（孩子 + 健康）。软文、带货、教育系统内部事务、纯时政一律挡掉。实测 800 余条抓取里只有个位数过关。

## 服务端接口

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/news` | 登录态 | 返回最新快照（带 ETag）与 `job` 抓取状态 |
| POST | `/api/news/refresh` | 登录态（只读成员不可） | 让手机立刻抓一次；后台线程跑，立即返回 `{ok, started, running}` |
| POST | `/api/news/ingest` | `X-News-Token` | 备用：PC 全量覆盖推送 |

推送是**全量覆盖**：采集端可以随时改过滤规则、重新聚簇，推一次就生效，服务端不留历史脏数据。
