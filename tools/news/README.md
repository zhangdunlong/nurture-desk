# 母婴资讯采集

给「暖橙育儿台」的资讯模块供数据。采集在**这台电脑**上跑，手机端只负责存和发。

```
tools/news/
├── sources.py        信源清单（加源/改源只动这个文件）
├── rule.py           关键词闸门与分类
├── collector.py      抓取 → 解析 → 过滤 → 聚簇 → 打分 → 滚动库
├── run.py            定时任务入口：采集 + 推送
├── push.py           单独推送 out/news.json
├── run.cmd           Windows 入口（给任务计划调用）
├── setup-task.ps1    注册/删除计划任务
├── config.json       推送地址与令牌（需自己建，见下）
└── out/
    ├── news.json     采集结果（也是发给服务端的那份）
    └── run.log       每次运行的记录
```

## 一次性配置

### 1. 拿推送令牌

服务端第一次启动时会在日志里打印：

```
[news] 推送令牌 xxxxxxxxxxxxxxxxxxxxxxxx
```

同时落在服务端的 `data/news_token.txt`。手机上的路径是
`/data/local/droidvm/rootfs/opt/workbench/data/news_token.txt`，用 adb 读：

```bash
# 用 `adb devices` 看你的设备序列号，填进 ADB_SERIAL
adb -s "$ADB_SERIAL" shell "su -c 'cat /data/local/droidvm/rootfs/opt/workbench/data/news_token.txt'"
```

### 2. 建 config.json

```json
{
  "baseUrl": "https://app.example.com",
  "token": "上一步拿到的那串"
}
```

### 3. 注册计划任务

```powershell
powershell -ExecutionPolicy Bypass -File tools\news\setup-task.ps1
```

默认每天 **07:10** 和 **19:10** 各跑一次。删除：

```powershell
powershell -ExecutionPolicy Bypass -File tools\news\setup-task.ps1 -Remove
```

### 4. 手动跑一次验证

```bat
cd tools\news
run.cmd
```

看到 `推送成功：N 条` 就通了。日志在 `out/run.log`。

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

**2. 抓不到不清空线上数据。** 某次运行如果一条都没采到，`run.py` 会跳过推送，页面继续显示上次的内容。避免某个源临时改版就把整个资讯页刷空。

**3. 关键词闸门宁可错杀。** 标题必须命中「核心词」（孕/婴/母乳/疫苗/辅食…），或者同时命中「宽词」+「语境词」（孩子 + 健康）。软文、带货、教育系统内部事务、纯时政一律挡掉。实测 825 条抓取里只有 17 条过关。

## 服务端接口

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/news` | 登录态 | 返回最新快照，带 ETag |
| POST | `/api/news/ingest` | `X-News-Token` | 全量覆盖，采集端推什么就是什么 |

推送是**全量覆盖**：采集端可以随时改过滤规则、重新聚簇，推一次就生效，服务端不留历史脏数据。
