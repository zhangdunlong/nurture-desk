# 新生儿喂养模块 · 信息架构与来源清单（待确认稿）

> 交付范围：出生后 0–28 天，重点覆盖头 7 天。独立模块，不改动现有 5 个页面的业务逻辑。
> 本文只做架构与来源定稿；代码在确认后写入。
> 最后核对：2026-12-06（本文件内所有链接均为当日实测访问）

---

## 0. 一句话结论

新增路由前缀 `/nb/*` 的独立子应用，复用既有 `Ev` 事件流、`Source` 注册表、`SourceChip`、`EvidenceBadge`、`Disclaimer` 与暖橙设计令牌；新增 8 个页面、8 类 `nb_*` 事件、7 条来源、15 条知识 + 4 条反误区、9 条最高级红线。既有模块仅需 2 处加法（路由分支、侧栏分组），`db.ts` / `store.ts` / `sync.ts` 零改动，因此跨设备同步与 JSON 备份自动生效。

---

## 1. 信息架构

### 1.1 路由与页面树

```
/nb                今日（模块首页）
├─ /nb/feed        喂养 · 计时器 + 补录 + 24h 节律轴
├─ /nb/diaper      尿便 · 分开记录 + 湿尿布目标
├─ /nb/growth      体重 · 黄疸（双曲线 + 打卡）
├─ /nb/check       「吃够了吗」核查 + 每日小结
├─ /nb/plan        清单 · 住院期 / 回家后（双栏）
├─ /nb/know        依据 · 15 条知识 + 4 条反误区
└─ /nb/red         就医红线 · 9 条 + 分级动作
```

模块内导航用**横向 chip 条**（不占用全局 TabBar 的 5 个位置），移动端 sticky 于 TopBar 下方，桌面端并入左侧栏「新生儿」分组。选 `/nb/` 而非 `/nb` 为落点，避免 hash 路由把 key 当路径写回（此坑已在现有 `NAV_ITEMS` 中修过）。

### 1.2 全局导航落位（决策点 D1）

| 位置 | 处理 | 影响 |
| --- | --- | --- |
| 移动端 TabBar | **保持 5 项不变**，首屏 Home 顶部加「新生儿喂养」大卡（孕 36 周后自动置顶） | 不动既有导航结构，拇指区仍可达 |
| 桌面侧栏 | 新增独立分组「新生儿」+ 8 个二级项 | 仅 `Sidebar` 内追加一段 map |
| 深链 | `#/nb/feed` 可分享、可收藏 | 与既有 hash 机制一致 |

备选：TabBar 换成 6 项（喂养 / 记录 / 时间轴 / 知识 / 我的）。代价是 360px 宽度下每项降至 60px，文字 12px 触底，且需改现有 `NAV_ITEMS`。**建议不采用**。

### 1.3 页面级结构与组件复用映射

| 页面 | 主体区块 | 复用组件 | 新增组件 |
| --- | --- | --- | --- |
| 今日 `/nb` | 日龄 Hero（日龄/小时龄/距上次喂养）+ 4 指标瓷片 + 今日待办 + 核查进度 + 红线常驻条 | `TopBar` `Ring` `SectionHead` `Disclaimer` `SourceChip` | `AgeHero` `NbStat` `NbQuickBar` |
| 喂养 `/nb/feed` | 计时器（左/右/暂停/拍嗝/结束）+ 快捷补录 + 今日累计 + 24h 节律轴 | `Sheet` `SourceChip` `EvidenceBadge` | `FeedTimer` `FeedRow` `DayRhythm` |
| 尿便 `/nb/diaper` | 尿 / 便分栏按钮 + 颜色性状选择器 + 湿尿布 6 次目标条 + 时间轴 | `Sheet` `SectionHead` | `DiaperPicker` `WetGauge` |
| 体重·黄疸 `/nb/growth` | 体重曲线（含 7%/10% 双标准带、恢复进度）+ 黄疸打卡卡（日龄分档、部位图） | `Chart`（既有 SVG 手绘） | `WeightBandChart` `JaundiceCard` |
| 核查 `/nb/check` | 5 项核查（可勾/自动算）+ 每日小结 + 一键导出当日 | `SectionHead` `SourceChip` | `CheckList` `DaySummary` |
| 清单 `/nb/plan` | 住院期 7 项 / 回家后 9 项，双栏 + 进度环 | `Ring` | `ChecklistColumn` |
| 依据 `/nb/know` | 15 条知识（可展开）+ 4 条反误区 + 来源表 | `EvidenceBadge` `SourceChip` `Sheet` | `NbKnowledgeCard` `MythCard` |
| 红线 `/nb/red` | 9 条分级卡 + 呼叫/就诊动作 + 弹窗触发器 | `Icon` | `NbRedCard` `RedAlertModal` |

### 1.4 数据模型（全部复用 `Ev`，零表结构变更）

事件类型统一 `nb_` 前缀，与既有 `node_done` / `todo` / `fetal_movement` / `contraction` / `medication` / `metric` 无冲突。所有记录带 `id` + `updatedAt`，因此既有 `mergeEvents` 的合并策略、`?mode=replace` 的全量替换、JSON 导入导出**全部直接可用**。

| type | 关键 payload | 说明 |
| --- | --- | --- |
| `nb_birth` | `bornAt`(ISO) `birthWeightG` `birthLengthCm` `deliveryMode`(`vaginal`/`csection`) `gestWeeks` `nicu` | 单例事件；缺失时模块进入「待录入出生信息」引导态 |
| `nb_feed` | `method`(`breast`/`bottle_ebm`/`formula`/`mixed`) `side`(`L`/`R`/`both`) `leftMin` `rightMin` `volumeMl` `burped` `cues[]` `latch`(`good`/`fair`/`poor`) `spitUp` | `at` 为开始时间，`endAt` 为结束时间 |
| `nb_diaper` | `kind`(`urine`/`stool`/`mixed`) `wet` `stoolColor`(`meconium`/`transitional`/`yellow`/`green`/`pale`/`bloody`) `stoolTexture`(`watery`/`loose`/`seedy`/`pasty`/`hard`) `amount` | 尿便分开计数，`wet` 为湿尿布布尔值 |
| `nb_weight` | `grams` `device`(`hospital`/`home`) `note` | 与孕母体重物理分离（不同主体，不合并曲线） |
| `nb_jaundice` | `site`(`face`/`chest`/`abdomen`/`limbs`/`palms_soles`) `valueMgDl?` `device`(`visual`/`transcutaneous`/`blood`) | 无数值也可打卡（部位分级） |
| `nb_vitd` | `iu`(默认 400) | 每日一次打卡 |
| `nb_vax` | `code`(`hepb1`/`hepb2`/`bcg`) `place` | 疫苗打卡 |
| `nb_task` | `listId`(`hospital`/`home`) `itemId` `done` | 清单勾选 |
| `nb_check` | `day` `wet` `stool` `feeds` `weightG` `alertness` `flags[]` | 每日小结快照 |

**唯一需要扩张的既有接口（决策点 D2）：** 是否允许 `Profile` 增加可选字段 `nbBirth?: { bornAt: string; birthWeightG: number; deliveryMode: string }`。理由：日龄/小时龄是模块全部推导的基准，放进 profile 可让 `updateProfile` 与同步直接复用。additive、可选，旧数据 `undefined` 时模块自行降级，不破坏任何既有读取路径。若不允许，则退化为从 `nb_birth` 事件读取（多一次查询，功能等价）。

### 1.5 派生算法（纯函数，`src/lib/nb/*.ts`，可单测）

| 函数 | 输出 | 边界处理 |
| --- | --- | --- |
| `ageOf(bornAt, now)` | `{dayAge, hours, minutes}` | 日龄按本地自然日 0 点切；乱序时间返回 0 不抛错 |
| `weightTrend(events, birthWeightG)` | `{currentG, lossPct, recovered, nadirDay, band}` | `lossPct` 为负（已超出生体重）时归一为 0，另给 `gainPct` |
| `feedStats(events, day)` | `{count, totalMin, leftMin, rightMin, lastAt, gapMin, longestGap}` | 跨零点按开始时间归属；断档不插值 |
| `diaperStats(events, day)` | `{wet, stool, lastStoolAt, firstStoolAt, meconiumAt}` | 湿尿布与便次分计，混合记录两边都计 |
| `jaundiceStage(dayAge)` | `'too-early' \| 'rising' \| 'peak' \| 'fading' \| 'prolonged'` | <2 天为 too-early（此时出现即红线） |
| `nbReminders(state, now)` | 提醒数组（分级） | 纯计算，无副作用 |
| `evalRedFlags(state)` | `{level, hits[]}` | 只返回最高级，避免告警疲劳 |

### 1.6 交互主流程（3 条）

**A. 产房首次哺乳**：`/nb` 首屏 → 未录 `nb_birth` 时置顶引导卡「录入出生信息（30 秒）」→ 录入后 Hero 显示「日龄 0 天 · 出生 2 小时」→ 待办第一条「产后 1 小时内开始早吸吮」→ 点开直接进 `/nb/feed` 计时器，默认选「左」，开始计时。

**B. 一次常规喂养**：`/nb/feed` → 点「左」开始 → 计时中可「换边」（自动结算左侧分钟数）→ 结束后弹 `Sheet`：是否拍嗝 / 含接 / 是否吐奶 → 保存为 `nb_feed` → 今日累计与 24h 节律轴即时更新 → 若距上次 >4 小时且 <3 月龄，核查卡出现黄色提示（非红线）。

**C. 异常升级**：任意页面记录命中红线条件 → 全屏 `RedAlertModal`（最高级），文案含「现在就该做什么」+ 分级动作（呼叫急救 / 立即就医 / 当日就诊）+ 来源 → 关闭需显式点「我知道了」；同规则同日只弹一次（`localStorage` 记 `seenAt`，不写服务端）；顶栏保留常驻红条直到当日结束。

### 1.7 提醒机制与其真实边界

纯前端应用，**没有** Service Worker / Web Push / 服务端定时器（受"零依赖 + Caddy + 静态文件"约束）。因此：

| 能力 | 实现 | 局限（如实告知用户） |
| --- | --- | --- |
| 到点提醒（维D、满月乙肝 2、42 天随访） | 进入应用时计算 + 今日待办 + 顶栏角标 | 关掉页面不会响 |
| 喂养间隔提示 | 前台计时/距上次喂养角标 | 同上 |
| 系统通知 | 可选 `Notification` API（需用户授权，且仅页面存活时） | iOS Safari 后台不可靠 |
| 真推送 | 需 WebPush + 服务端密钥 | **超出零依赖约束，列为 P3 不做** |

这一点必须写进 UI 说明，不能让人以为「设了就会响」。

---

## 2. 知识条目清单（15 条 + 4 条反误区）

字段沿用既有 `KnowledgeItem`：`evidence` ∈ `[指南推荐]/[专家共识]/[民俗参考]`，`sourceId` + `sourceLocator` + `reviewedAt`。

| # | 标题 | 核心结论（界面上的一句话） | 等级 | 来源 | 数值核验 |
| --- | --- | --- | --- | --- | --- |
| 1 | 产后 1 小时内开始早吸吮 | 肌肤接触不间断，1 小时内让新生儿吸吮，并持续到首次哺乳自然结束 | 指南推荐 | CNS-0-6-2022 准则二 | 1 小时 ✓ 原文 |
| 2 | 第一口必须是母乳（初乳） | 初乳量少但足够；第一口给母乳可减少过敏、黄疸、体重下降与低血糖 | 指南推荐 | CNS-0-6-2016 准则一 | ✓ 原文 |
| 3 | 不喂糖水、不轻易加配方奶、不过度消毒乳头 | 正常分娩下不加糖水与奶粉；吸吮前不需过分擦拭或消毒乳头 | 指南推荐 | CNS-0-6-2016 准则一 关键推荐 | ✓ 原文 |
| 4 | 维生素 K1 1mg 肌注 | 新生儿出生后应肌内注射维生素 K1 1mg，预防维生素 K 缺乏性出血 | 指南推荐 | CNS-0-6-2016 准则四 | 1mg ✓ 原文 |
| 5 | 首次洗澡不必急在产房完成 | 原则是「稳定、保暖优先，延迟首次洗澡」；具体时点各院不同 | 专家共识 | UTD-NB-ROUTINE | 6–24h ✗ 无来源 → 留空「请咨询医生」 |
| 6 | 袋鼠式护理（不间断肌肤接触） | 母婴同室、持续肌肤接触，稳定体温与血糖、促进开奶 | 指南推荐 | WHO-IPC-2018 + CNS-0-6-2022 准则二 | ✓ |
| 7 | 按需喂养：不看表，看信号 | 两侧交替、先吸空一侧再换；不强行拉长夜间间隔 | 指南推荐 | CNS-0-6-2022 准则三 | 次数并列见下 |
| 8 | 识别饥饿信号（哭是最后一步） | 早期：张嘴、觅食、吃手；中期：躁动；晚期：哭闹 | 指南推荐 | CNS-0-6-2022 准则三「哭闹是最晚信号」 | ✓ 原句 |
| 9 | 前奶后奶不是两种奶 | 同一次哺乳中脂肪含量渐增；吸空一侧比「掐表换边」更有意义 | 专家共识 | UTD-BF-INIT | 无数值 |
| 10 | 胃容量很小，第 4–5 天乳量上来 | 出生第 1 天胃容量以毫升计，前几天「看起来没奶」是生理常态 | 专家共识 | UTD-BF-INIT | 5–7 / 22–27 / 45–60 ml **待逐字核对**，界面加「以查房医嘱为准」 |
| 11 | 「吃够了吗」每日核查卡 | 湿尿布 ≥6 且尿色淡、胎便 24h 内、3 天转黄、体重看趋势、吃饱后安静或自行松口 | 指南推荐 | AAP-BF-2022 + UTD-NB-ROUTINE | ≥6、24h ✓ 通行口径；48h 无胎便→就医 ✓ |
| 12 | 生理性体重下降：**两套标准并列** | 2–3 天最低点，之后回升；**CNS：≤7%；UpToDate/AAP：足月儿可达 10%，10–14 天恢复** | 指南推荐 | CNS-0-6-2016（7%）+ UTD-NB-ROUTINE / AAP-BF-2022（10%） | 7% ✓ 原文；10% + 10–14 天 **待逐字核对** |
| 13 | 黄疸：按日龄看，不按「黄不黄」看 | 2–3 天出现、4–5 天高峰；自然光下观察；异常即就诊 | 指南推荐 | UTD-NB-ROUTINE | 时间线待核对；红线条件 ✓ |
| 14 | 维D 400IU、不补钙、6 月内不喂水 | 生后数日起每日维生素 D3 10μg(400IU)；纯母乳不需补钙；纯母乳满足全部液体需要 | 指南推荐 | CNS-0-6-2016 准则二/四 | 400IU ✓、不补钙 ✓、不喂水 ✓ |
| 15 | 加配方奶要有医学指征 | 顺序：先评估含接与频率 → 哺乳支持 → 确有指征才补，且优先用挤出的母乳 | 指南推荐 | CNS-0-6-2016 准则五 + AAP-BF-2022 | 无数值 |

反误区（`kind: 'myth'`，沿用「流传说法 → 为什么错 → 正确的做法」三段式）：

| # | 流传说法 | 纠正要点 | 等级 | 来源 |
| --- | --- | --- | --- | --- |
| M1 | 「刚生完没奶，先喂点配方奶垫垫」 | 初乳以毫升计但匹配新生儿胃容量；加奶会降低吸吮频次、拉长下奶时间 | 指南推荐 | CNS-0-6-2016 准则一/五 |
| M2 | 「喂点水去火 / 葡萄糖水退黄」 | 6 月龄内不喂水；额外液体挤占奶量、增加感染风险，黄疸靠**增加喂养**而非喂水 | 指南推荐 | CNS-0-6-2016 准则二 + AAP-BF-2022 |
| M3 | 「三小时喂一次，定时定量才规律」 | 3 月龄内不强求次数与时间；规律是婴儿自己建立的（生后 2–4 周） | 指南推荐 | CNS-0-6-2022 准则三 |
| M4 | 「枕秃、肋骨外翻就是缺钙」 | 纯母乳不缺钙，缺的是维生素 D；这些体征多为生理性或需医生评估，不自行补钙 | 指南推荐 | CNS-0-6-2016 准则四 |

---

## 3. 来源清单（7 条，按当日实测状态标注）

`status` 规则沿用既有注册表：`verified` = 链接与版本已实测；`pending` = 内容已摘录但链接/版本需二次核对（界面灰标，不作定稿引用）。

| id | 机构 | 文件 | 年份 / 版本 | 链接 | 状态 |
| --- | --- | --- | --- | --- | --- |
| `CNS-0-6-2022` | 中国营养学会 | 《0~6 月龄婴儿母乳喂养指南》，属《中国婴幼儿喂养指南（2022）》 | 2022，2022-06-01 发布 | `cnsoc.org/chpolicy/2622002017.html` | **pending**（核心信息页为图片版）；六条准则已用发布会实录逐条核对：`cnsoc.org/learnnews/2622002015.html` |
| `CNS-0-6-2016` | 中国营养学会 | 《6 月龄内婴儿母乳喂养指南》，适用出生 1~180 天 | 2016（2016-04 发布） | `cnsoc.org/acadconfn/70172120289.html` | **verified** |
| `WHO-IYCF` | WHO / UNICEF | Infant and young child feeding（fact sheet） | 页面更新 2026-08-04 | `who.int/news-room/fact-sheets/detail/infant-and-young-child-feeding` | **verified** |
| `WHO-IPC-2018` | WHO | WHO recommendations: intrapartum care for a positive childbirth experience | 2018（2018-02-07），ISBN 978-92-4-155021-5 | `who.int/publications/i/item/9789241550215` | **verified** |
| `AAP-BF-2022` | 美国儿科学会（AAP） | Policy Statement: Breastfeeding and the Use of Human Milk | Pediatrics 2022;150(1):e2022057988，doi:10.1542/peds.2022-057988 | `doi.org/10.1542/peds.2022-057988` | **verified** |
| `UTD-NB-ROUTINE` | UpToDate | Overview of the routine management of the healthy newborn infant | 主题更新 2026-04-21，文献综述至 2026-11 | `uptodate.com/contents/overview-of-the-routine-management-of-the-healthy-newborn-infant` | **verified**（订阅制，需机构账号） |
| `UTD-BF-INIT` | UpToDate | Initiation of breastfeeding | 主题更新 2026-06-24，文献综述至 2026-11 | `uptodate.com/contents/initiation-of-breastfeeding` | **verified**（订阅制） |

复用既有来源：`NHC-EPI-2025`（免疫程序 2025 版，既有状态 **pending**）→ 乙肝第 1/2 剂与卡介苗时点因此同样灰标，界面写「时点以接种单位与免疫程序原文为准」。

**已核到的原文级事实（可直接落库）**

- 2016 指南六条：①产后尽早开奶，坚持新生儿第一口食物是母乳 ②坚持 6 月龄内纯母乳喂养 ③顺应喂养，建立良好的生活规律 ④生后数日开始补充维生素 D，不需补钙 ⑤婴儿配方奶是不能纯母乳喂养时的无奈选择 ⑥监测体格指标，保持健康生长。
- 2016 指南关键推荐：「出生体重下降只要不超过出生体重的 7% 就应坚持纯母乳喂养」「婴儿吸吮前不需过分擦拭或消毒乳头」「正常分娩情况下，不宜添加糖水和奶粉」「新生儿出生后应肌内注射维生素 K1 1mg」「婴儿生后数日开始每日补充维生素 D3 10μg（400IU）」「纯母乳喂养的婴儿不需要补钙」「一般每天喂奶次数在 8 次以上，生后最初在 10 次以上」。
- 2022 指南六条：①母乳是婴儿最理想的食物，坚持 6 月龄内纯母乳喂养 ②生后 1 小时内开奶，重视尽早吸吮 ③回应式喂养，建立良好的生活规律 ④适当补充维生素 D，母乳喂养不需要补钙 ⑤任何动摇母乳喂养的想法和举动都必须咨询医生和其他专业人员，并由他们帮助做出决定 ⑥定期监测体格指标，保持健康生长。
- WHO/UNICEF：出生 1 小时内开奶、6 个月纯母乳、持续至 2 岁或以上；除医学需要外不添加任何食物或饮品（**包括水**）。

---

## 4. 口径冲突与需你拍板的 6 项（重要）

我没有替你二选一，下列按「并列展示 + 各自带来源」处理，但需要你确认呈现口径：

| # | 冲突点 | 你的原始要求 | 来源实际口径 | 我的处理建议 |
| --- | --- | --- | --- | --- |
| C1 | 单侧时长 | 单侧 10–15 分钟 | CNS-2022 准则三明确「不要强求喂奶次数和时间，特别是 3 月龄内」 | 把「10–15 分钟」降级为 `[民俗参考]`，并紧邻给出正确口径（以有效吸吮、吞咽声、吃饱表现判断）。**不建议**把计时器设成 15 分钟自动提醒换边 |
| C2 | 维D 起点 | 2 周后 400IU | CNS-2016/2022：**生后数日**开始每日 400IU | 默认按指南「生后数日」；提醒卡同时写「部分机构习惯 2 周后开始，以儿科医嘱为准」。若你坚持 2 周，则降级为 `[专家共识]` 并注明与指南不一致 |
| C3 | 体重下降阈值 | 双标准并列（7% / 10%） | 已实证：CNS 7%；10% 与 10–14 天恢复需逐字核对原文 | 曲线同屏画两条参考线（7% 实线 / 10% 虚线），结论文案按区间分档，不给单一判决 |
| C4 | 首次洗澡 | 6–24 小时后 | 七个来源中无该时间窗的明确表述 | 只写原则（延迟、保暖优先），时间窗留空并写「具体时点请咨询医生」，不编数字 |
| C5 | 黄疸专用指南 | 未列入允许清单 | AAP 另有《Hyperbilirubinemia in the Newborn Infant ≥35 Weeks' Gestation》(2022) | 目前用 UTD-NB-ROUTINE + AAP-BF-2022 支撑；**是否允许追加该条来源？** 追加会使黄疸阈值有据可依，但突破你给的"仅用"清单 |
| C6 | 喂养频次 | 8–12 次/日 | CNS：「8 次以上，生后最初 10 次以上」；WHO/BFHI 常用 8–12 次 | 并列显示「8 次以上（最初可 >10）」与「8–12 次」，不合并成一个数 |

另有 2 处需注意的既有缺陷（不动，仅报告）：

- `src/lib/redflags.ts` 中 `rf-fever` / `rf-breath` / `rf-feeding` / `rf-jaundice` 等新生儿红线的 `sourceId` 全部指向 `AAP-SLEEP-2022`（睡眠环境指南），与条目内容不匹配。新模块会用正确来源另建一套，既有页面保持原样；建议后续单独修。
- 既有 `StaleNote` 组件里的判断恒为 0 条（表达式在构建期就固定），属展示性 bug，不影响本模块。

---

## 5. 三场景自检（验收断言，写完代码后逐条跑）

| 场景 | 输入 | 必须成立 | 不得出现 |
| --- | --- | --- | --- |
| S1 出生 2 小时首次哺乳 | `bornAt = now − 2h`，出生体重 3200g | Hero「日龄 0 天 · 出生 2 小时」；待办首条「产后 1 小时内开始早吸吮」；计时器可选左/右并落库；湿尿布 0/6；体重下降 0%；黄疸显示「尚未进入观察窗（2–3 天出现）」 | 不弹红线；不显示「已错过」；不因缺少既往记录而空白 |
| S2 第 3 天体重下降 8% | 3200g → 2944g，日龄 3 | 曲线落在 7% 与 10% 两线之间；文案「超过 CNS 7%，未达 10%，先评估含接与频率 + 哺乳支持，不自行加配方奶」；核查卡湿尿布不足 6 时黄标 | 不弹最高级红线（未命中其他条件）；不只显示单一 7% 判决；不出现「必须加奶粉」 |
| S3 第 5 天黄疸加深 | 日龄 5，部位 chest → limbs | 阶段显示「高峰」；部位蔓延至四肢/手足心即触发红线弹窗（当日就诊）；若同时嗜睡拒奶 → 升级立即就医；知识卡高亮「增加喂养、光疗不停止母乳」 | 不误判为「正常生理性」；弹窗不能被点遮罩一键关掉；同规则不重复弹 |

---

## 6. 落地清单（确认后按此顺序写）

1. `src/knowledge/sources.ts` 追加 7 条（不改既有 8 条）
2. `src/knowledge/nb-items.ts` 新增 15 + 4 条（复用 `KnowledgeItem` 类型）
3. `src/lib/nb/{age,weight,feed,diaper,jaundice,reminders,redflags,checklists}.ts` 纯函数 + 单测
4. `src/pages/nb/` 8 个页面 + `src/styles/nb.css`（全部 `nb-` 前缀，不污染既有 class）
5. `src/App.tsx` 加 8 行路由分支；`src/ui/components.tsx` 加 1 个侧栏分组
6. `npm run lint:compat`（禁 flex gap / `:has()` / `dvh` / `.at()`）+ `npm run build` + `ui-check` 360×780 溢出与触控尺寸
7. 三场景自检 → 手机端 Caddy 实测

**回滚**：删 `src/pages/nb`、`src/lib/nb`、`src/knowledge/nb-items.ts`、`src/styles/nb.css`，还原 `App.tsx` 与 `components.tsx` 两处加法即可；数据侧 `nb_*` 事件不删也无害（既有页面不读取）。

---

## 7. 需要你回复的 5 个决策

| 编号 | 问题 | 我的建议 |
| --- | --- | --- |
| D1 | 模块入口：桌面侧栏 + 首页卡片（TabBar 保持 5 项），还是换成 6 项 Tab？ | 前者 |
| D2 | 允许 `Profile` 增加可选 `nbBirth` 字段吗？ | 允许（additive，旧数据自动降级） |
| D3 | 是否允许追加 AAP 2022 高胆红素血症指南作为第 8 条来源？ | 允许（黄疸阈值才有据） |
| D4 | 单侧 10–15 分钟：按 C1 降级为 `[民俗参考]` 并给正确口径，还是坚持作为主口径？ | 降级 |
| D5 | 维D 起点：按指南「生后数日」，还是按你说的「2 周后」？ | 按指南，另注机构差异 |
