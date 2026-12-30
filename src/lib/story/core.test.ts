import { describe, expect, it } from 'vitest';
import {
  batchCount,
  charCount,
  dailyPicks,
  dayNumber,
  originOf,
  readingMinutes,
  stageName,
  stageNote,
  stageOf,
  stageRange,
  STORY_ORIGINS,
  STORY_STAGES,
  STORY_TAGS,
  weekNumber,
  weeklyPick,
  type Story,
  type StoryStage,
} from './core';
import { STORIES, storiesOf, storyById, weeklyPoolOf } from './tales';
import { TAIJIAO } from './tales/taijiao';
import { TIPS } from './tales/tips';
import { addDays } from '../date';

/* 造一个只有 id 的最小池子：轮换算法只认 id，不关心内容 */
function pool(n: number): { id: string }[] {
  const out: { id: string }[] = [];
  for (let i = 0; i < n; i++) out.push({ id: 's' + i });
  return out;
}

function ids(items: { id: string }[]): string[] {
  return items.map(function (x) {
    return x.id;
  });
}

function overlap(a: string[], b: string[]): number {
  let n = 0;
  a.forEach(function (id) {
    if (b.indexOf(id) >= 0) n++;
  });
  return n;
}

describe('故事分龄', () => {
  it('八段齐全且 key 不重复', function () {
    const keys = STORY_STAGES.map(function (s) {
      return s.key;
    });
    expect(keys.length).toBe(8);
    expect(new Set(keys).size).toBe(8);
  });

  it('每一段都有名字、区间和讲法提示', function () {
    STORY_STAGES.forEach(function (s) {
      expect(stageName(s.key).length).toBeGreaterThan(0);
      expect(stageRange(s.key).length).toBeGreaterThan(0);
      // 讲法提示是这个模块唯一「教怎么念」的地方，空着等于这一段只有正文没有用法
      expect(stageNote(s.key).length).toBeGreaterThan(10);
    });
  });

  /* 边界值逐个钉死：183 / 365 / 730 / 1095 这四天是分段的接缝，
     改任何一处阈值都会让「6 个月整」这类临界日期落到相邻段里去。 */
  it('按天龄切段，边界日归后一段', function () {
    const born = '2026-01-01';
    const cases: [number, StoryStage][] = [
      [0, 'B0'],
      [182, 'B0'],
      [183, 'B6'],
      [364, 'B6'],
      [365, 'Y1'],
      [729, 'Y1'],
      [730, 'Y2'],
      [1094, 'Y2'],
      [1095, 'Y3'],
      [2000, 'Y3'],
    ];
    cases.forEach(function (c) {
      const today = addDays(born, c[0]);
      expect(stageOf({ bornAt: born, weeks: 0, today: today })).toBe(c[1]);
    });
  });

  it('没有出生记录时按孕周切两段', function () {
    expect(stageOf({ bornAt: '', weeks: 20, today: '2026-12-09' })).toBe('P0');
    expect(stageOf({ bornAt: '', weeks: 27, today: '2026-12-09' })).toBe('P0');
    expect(stageOf({ bornAt: '', weeks: 28, today: '2026-12-09' })).toBe('P1');
    expect(stageOf({ bornAt: '', weeks: 40, today: '2026-12-09' })).toBe('P1');
  });

  /* 区间文案必须与 stageOf 的 28 周阈值同口径：28 周整已经归 P1，
     文案若还写「P0 孕 20–28 周」，28 周的家长会看到 P1 却被告知还在 P0。 */
  it('胎教两段的区间文案与 28 周阈值一致', function () {
    expect(stageRange('P0')).toBe('孕 20–27 周');
    expect(stageRange('P1')).toBe('孕 28 周–出生');
  });

  /* 出生日期在「今天」之后（预览日期被挪回孕期）：不能算出负月龄，
     也不能因此判成 B0 —— 那是「已经生了」的判断，而这时还没生。 */
  it('出生日还没到就回落到孕期，不出现负月龄', function () {
    expect(stageOf({ bornAt: '2027-01-20', weeks: 30, today: '2026-12-09' })).toBe('P1');
    expect(stageOf({ bornAt: '2027-01-20', weeks: 22, today: '2026-12-09' })).toBe('P0');
  });

  it('出生日期格式不对时按孕周处理', function () {
    expect(stageOf({ bornAt: '去年', weeks: 33, today: '2026-12-09' })).toBe('P1');
    expect(stageOf({ bornAt: undefined, weeks: 12, today: '2026-12-09' })).toBe('P0');
  });

  /* LONG 是按篇幅分的层，不是年龄层：孩子三岁之后也不会「自动进入长篇」，
     它永远只能从「全部故事」里自己点开。否则每天的睡前读物会突然变长五倍。 */
  it('stageOf 永远不会返回 LONG', function () {
    const days = [0, 183, 365, 730, 1095, 3000];
    days.forEach(function (d) {
      const today = addDays('2020-01-01', d);
      expect(stageOf({ bornAt: '2020-01-01', weeks: 0, today: today })).not.toBe('LONG');
    });
    [10, 28, 40, 43].forEach(function (w) {
      expect(stageOf({ bornAt: '', weeks: w, today: '2026-12-09' })).not.toBe('LONG');
    });
  });
});

describe('每日轮换', () => {
  it('同一天同一偏移得到同一批（确定性）', function () {
    expect(ids(dailyPicks(pool(7), '2026-12-09', 3, 0))).toEqual(ids(dailyPicks(pool(7), '2026-12-09', 3, 0)));
  });

  it('同一批里不出现重复的一篇', function () {
    const picked = dailyPicks(pool(7), '2026-12-09', 3, 0);
    expect(new Set(ids(picked)).size).toBe(picked.length);
  });

  /* 这条是「每天都有不同故事」的核心断言：
     池子能整除时，今天和明天两批必须完全不重合。 */
  it('相邻两天不重合（池子整除时）', function () {
    const p = pool(6);
    const today = ids(dailyPicks(p, '2026-12-09', 3, 0));
    const tomorrow = ids(dailyPicks(p, '2026-12-10', 3, 0));
    expect(overlap(today, tomorrow)).toBe(0);
    expect(today.length).toBe(3);
    expect(tomorrow.length).toBe(3);
  });

  /* 7 篇分 3 批没法做到完全不重合（3+3+3 > 7），但最多只能重叠 1 篇：
     若允许重叠 2 篇，用户看到的就是「换了一批还是这些」。 */
  it('池子不能整除时相邻两天最多重叠一篇', function () {
    const p = pool(7);
    const today = ids(dailyPicks(p, '2026-12-09', 3, 0));
    const tomorrow = ids(dailyPicks(p, '2026-12-10', 3, 0));
    expect(today.length).toBe(3);
    expect(tomorrow.length).toBe(3);
    expect(overlap(today, tomorrow)).toBeLessThanOrEqual(1);
  });

  it('跨月与跨年都连续，不会在某一天卡住', function () {
    const p = pool(6);
    const a = ids(dailyPicks(p, '2026-12-31', 3, 0));
    const b = ids(dailyPicks(p, '2027-01-01', 3, 0));
    expect(overlap(a, b)).toBe(0);
  });

  it('换一批会得到另一批，且能转回原处', function () {
    const p = pool(6);
    const first = ids(dailyPicks(p, '2026-12-09', 3, 0));
    const second = ids(dailyPicks(p, '2026-12-09', 3, 1));
    const back = ids(dailyPicks(p, '2026-12-09', 3, 2));
    expect(overlap(first, second)).toBe(0);
    expect(back).toEqual(first);
  });

  it('批次数量按池子大小算，池子为空时为 0', function () {
    expect(batchCount(6, 3)).toBe(2);
    expect(batchCount(7, 3)).toBe(3);
    expect(batchCount(3, 3)).toBe(1);
    expect(batchCount(2, 3)).toBe(1);
    expect(batchCount(0, 3)).toBe(0);
  });

  it('池子比每批还小时不重复、也不报错', function () {
    const picked = dailyPicks(pool(2), '2026-12-09', 3, 0);
    expect(picked.length).toBe(2);
    expect(new Set(ids(picked)).size).toBe(2);
    expect(dailyPicks([], '2026-12-09', 3, 0)).toEqual([]);
  });

  it('负偏移不会算出负数下标（不返回空洞）', function () {
    const picked = dailyPicks(pool(6), '2026-12-09', 3, -1);
    expect(picked.length).toBe(3);
    picked.forEach(function (x) {
      expect(x).toBeTruthy();
    });
  });

  it('纪元日序号逐日递增 1', function () {
    expect(dayNumber('2026-12-10') - dayNumber('2026-12-09')).toBe(1);
    expect(dayNumber('不是日期')).toBe(0);
  });
});

describe('本周固定篇', () => {
  /* 整个「周一起算」是建立在纪元日恰好是周一上的。这条钉死它 ——
     以后有人改 EPOCH，这条会先红，而不是等用户发现「周三就换篇了」。 */
  it('纪元日 2024-01-01 确实是周一', function () {
    expect(new Date('2024-01-01T00:00:00Z').getUTCDay()).toBe(1);
    expect(dayNumber('2024-01-01')).toBe(0);
  });

  it('同一周内七天拿到同一篇', function () {
    const p = pool(12);
    const first = weeklyPick(p, '2024-01-01');
    for (let d = 1; d <= 6; d++) {
      expect(weeklyPick(p, addDays('2024-01-01', d))).toBe(first);
    }
  });

  it('周一换一篇，周日还是上周那篇', function () {
    const p = pool(12);
    const sun = weeklyPick(p, '2024-01-07');
    const mon = weeklyPick(p, '2024-01-08');
    expect(mon).not.toBe(sun);
    expect(weekNumber('2024-01-08') - weekNumber('2024-01-07')).toBe(1);
  });

  it('池子转完一圈回到同一篇', function () {
    const p = pool(12);
    const base = '2024-03-04';
    expect(weeklyPick(p, addDays(base, 7 * 12))).toBe(weeklyPick(p, base));
    expect(weeklyPick(p, addDays(base, 7 * 11))).not.toBe(weeklyPick(p, base));
  });

  it('池子为空或日期不合法时返回 undefined，不抛错', function () {
    expect(weeklyPick([], '2026-12-09')).toBeUndefined();
    expect(weeklyPick(pool(3), '不是日期')).toBeTruthy();
  });

  it('只有胎教两段有固定篇，两段各自成池，池子里全是本段韵文且都带念法/方向/想说的话', function () {
    const p0 = weeklyPoolOf('P0');
    const p1 = weeklyPoolOf('P1');
    expect(p0.length).toBeGreaterThanOrEqual(10);
    expect(p1.length).toBeGreaterThanOrEqual(8);
    expect(weeklyPoolOf('B0')).toEqual([]);
    expect(weeklyPoolOf('Y1')).toEqual([]);
    expect(weeklyPoolOf('LONG')).toEqual([]);
    /* P0 与 P1 分池：合池 22 篇对 12 周孕期来说会退化成「一周换一篇」 */
    p0.forEach(function (s) {
      expect(s.id.indexOf('p0-r-')).toBe(0);
      expect(s.stage).toBe('P0');
      expect(s.tip && s.tip.length).toBeGreaterThanOrEqual(8);
      expect(s.direction && s.direction.length).toBeGreaterThan(0);
      expect(s.toBaby && s.toBaby.length).toBeGreaterThan(0);
    });
    p1.forEach(function (s) {
      expect(s.id.indexOf('p1-r-')).toBe(0);
      expect(s.stage).toBe('P1');
      expect(s.tip && s.tip.length).toBeGreaterThanOrEqual(8);
      expect(s.direction && s.direction.length).toBeGreaterThan(0);
      expect(s.toBaby && s.toBaby.length).toBeGreaterThan(0);
    });
  });
});

describe('朗读时长', () => {
  it('再短的正文也至少算 1 分钟', function () {
    expect(readingMinutes(['很短。'])).toBe(1);
    expect(readingMinutes([])).toBe(1);
  });

  /* 按 200 字/分钟向上取整：宁可说长一点，不要让「约 1 分钟」的承诺落空 */
  it('按 200 字/分钟向上取整', function () {
    expect(readingMinutes(['字'.repeat(200)])).toBe(1);
    expect(readingMinutes(['字'.repeat(201)])).toBe(2);
    expect(readingMinutes(['字'.repeat(400)])).toBe(2);
    expect(readingMinutes(['字'.repeat(401)])).toBe(3);
  });

  it('字数统计忽略空白', function () {
    expect(charCount(['一二三', '四 五'])).toBe(5);
  });
});

describe('故事库', () => {
  it('id 不重复', function () {
    const list = STORIES.map(function (s) {
      return s.id;
    });
    expect(new Set(list).size).toBe(list.length);
  });

  it('八个阶段都至少有 6 篇（否则每天三篇很快就会重复）', function () {
    STORY_STAGES.forEach(function (s) {
      expect(storiesOf(s.key).length).toBeGreaterThanOrEqual(6);
    });
  });

  it('每篇都有标题、正文、出处和标签', function () {
    STORIES.forEach(function (s: Story) {
      /* 允许单字标题：P1 韵文收了王维《画》，标题就是一个「画」字 */
      expect(s.title.trim().length).toBeGreaterThan(0);
      expect(s.paras.length).toBeGreaterThanOrEqual(3);
      expect(s.from.length).toBeGreaterThan(0);
      expect(s.tags.length).toBeGreaterThan(0);
      s.paras.forEach(function (p) {
        expect(p.trim().length).toBeGreaterThan(0);
      });
    });
  });

  /* 2026-12 审查：P1 原有 18 篇是「已出生小孩『我』」的第一人称，胎教时「我」不是胎儿。
     已改成对肚子里宝宝说的「你」或爸爸妈妈口吻；这 18 篇不许再出现单数的「我」。 */
  it('胎教 P1 面向宝宝：原小孩第一人称的 18 篇都是「你」口吻', function () {
    const ids = [
      'p1-pocket', 'p1-windowlight', 'p1-bike', 'p1-soup', 'p1-snowman', 'p1-books',
      'p1-postbox', 'p1-sewing', 'p1-pond', 'p1-toybox', 'p1-cradle', 'p1-name',
      'p1-morning', 'p1-sweater', 'p1-musicbox', 'p1-moonwalk', 'p1-shop', 'p1-home',
    ];
    ids.forEach(function (id) {
      const s = storyById(id);
      expect(s && s.stage).toBe('P1');
      const t = s ? s.paras.join('') : '';
      expect(/你/.test(t)).toBe(true);
      expect(/我(?!们)/.test(t)).toBe(false);
    });
  });

  /* 2026-12 复查：P0 胎教段还残留 12 篇「已出生小孩『我』」第一人称生活场景
     （吃桃子、海边捡贝壳、烤面包、浇花、点蜡烛……）。同样改成爸爸妈妈对肚子里
     宝宝说的「你」口吻，这 12 篇不许再出现单数的「我」。 */
  it('胎教 P0 面向宝宝：原小孩第一人称的 12 篇都是「你」口吻', function () {
    const ids = [
      'p0-window', 'p0-bread', 'p0-shell', 'p0-sock', 'p0-peach', 'p0-goldfish',
      'p0-lantern', 'p0-appleseed', 'p0-quilt', 'p0-candle', 'p0-garden', 'p0-breath',
    ];
    ids.forEach(function (id) {
      const s = storyById(id);
      expect(s && s.stage).toBe('P0');
      const t = s ? s.paras.join('') : '';
      expect(/你/.test(t)).toBe(true);
      expect(/我(?!们)/.test(t)).toBe(false);
    });
  });

  /* 分段的目的是「念一段、看一眼孩子」。卡住呼吸的是篇幅，不是句号数量：
     一段最多 4 个句末标点（对话体里一问一答各算一个）、最多 60 字。 */
  it('每一段都能一口气念完', function () {
    STORIES.forEach(function (s) {
      s.paras.forEach(function (p) {
        expect((p.match(/[。！？]/g) || []).length).toBeLessThanOrEqual(4);
        expect(charCount([p])).toBeLessThanOrEqual(60);
      });
    });
  });

  it('两岁以下的故事不带提问', function () {
    const small: StoryStage[] = ['P0', 'P1', 'B0', 'B6', 'Y1'];
    STORIES.forEach(function (s) {
      if (small.indexOf(s.stage) >= 0) expect(s.ask).toBeUndefined();
    });
  });

  it('2 岁以上的故事带 1–3 个提问', function () {
    STORIES.forEach(function (s) {
      if (s.stage !== 'Y2' && s.stage !== 'Y3') return;
      expect(s.ask && s.ask.length).toBeGreaterThanOrEqual(1);
      expect(s.ask && s.ask.length).toBeLessThanOrEqual(3);
    });
  });

  it('按 id 能取回，取不到返回 undefined', function () {
    expect(storyById('y3-duckling')?.title).toBe('丑小鸭');
    expect(storyById('不存在')).toBeUndefined();
  });

  /* 念法表是按 id 挂上去的，漏一篇不会有任何报错 —— 详情页只是少一行，
     而少的那一行恰恰是「怎么念」里最有用的东西。所以整体断言，一篇不许漏。 */
  it('每一篇都有念法，且是一句能照着做的短句', function () {
    STORIES.forEach(function (s) {
      expect(s.tip && s.tip.length).toBeGreaterThanOrEqual(8);
      expect(s.tip && s.tip.length).toBeLessThanOrEqual(40);
      // 空话不算念法：念的人照着「有感情地朗读」做不出任何动作
      expect(String(s.tip)).not.toMatch(/有感情|声情并茂|朗读技巧/);
    });
  });

  it('念法表里没有对不上篇目的孤儿条目', function () {
    Object.keys(TIPS).forEach(function (id) {
      expect(storyById(id)).toBeTruthy();
    });
    expect(Object.keys(TIPS).length).toBe(STORIES.length);
  });

  it('每个标签都至少有 3 篇可筛', function () {
    STORY_TAGS.forEach(function (t) {
      const n = STORIES.filter(function (s) {
        return s.tags.indexOf(t) >= 0;
      }).length;
      expect(n).toBeGreaterThanOrEqual(3);
    });
    expect(STORY_TAGS.length).toBe(7);
  });

  /* 字数是这个模块最容易悄悄退化的东西：改一版文案，篇篇短回一百字，
     用户的感觉就是「故事太短了」，而单测不会报错。所以每段的区间都钉死。
     区间口径：P0/P1 胎教两分钟上下（孕晚期一次胎教十几分钟，太长念的人也累）；
     B0/B6 两百字左右（这个月龄听不完更长的）；Y1/Y2/Y3 逐段加长；
     LONG 五到七分钟，一篇顶三篇。 */
  it('每段的篇幅落在该段的区间里', function () {
    const band: [StoryStage, number, number][] = [
      ['P0', 240, 360],
      ['P1', 270, 400],
      ['B0', 170, 300],
      ['B6', 190, 330],
      ['Y1', 220, 390],
      ['Y2', 300, 560],
      ['Y3', 350, 680],
      ['LONG', 850, 1500],
    ];
    band.forEach(function (b) {
      storiesOf(b[0]).forEach(function (s) {
        const n = charCount(s.paras);
        expect(n).toBeGreaterThanOrEqual(b[1]);
        expect(n).toBeLessThanOrEqual(b[2]);
      });
    });
  });

  it('短篇不超过 4 分钟，长篇在 5–8 分钟', function () {
    STORIES.forEach(function (s) {
      const m = readingMinutes(s.paras);
      if (s.stage === 'LONG') {
        expect(m).toBeGreaterThanOrEqual(5);
        expect(m).toBeLessThanOrEqual(8);
      } else {
        expect(m).toBeLessThanOrEqual(4);
      }
    });
  });

  /* 长篇的「长」靠段数堆，不靠段变长：一段还是念一口的长度，
     念的人随时可以停下来不说话。 */
  it('长篇段数足够多（一段仍是短段）', function () {
    storiesOf('LONG').forEach(function (s) {
      expect(s.paras.length).toBeGreaterThanOrEqual(50);
    });
  });
});

/* 2026-12-29 胎教两段（P0/P1）重新设计时定下的选材红线，写成断言防止以后补写时滑回去。
   六条红线：① 视角（不出现已出生幼儿的生活场景）② 情绪安全 ③ 身体安全
   ④ 认知负荷（P0 不做教学任务）⑤ 视角自洽 ⑥ 生命意象（不写凋零与分离）。
   机器查不了 ④⑤⑥，但 ② 和「重写过的篇目不许退回原词」都能钉死。 */
describe('胎教选材红线', function () {
  /* 情绪红线：身材、时间、竞争、节食、身体不适。
     这些词出现在胎教故事里，孕妈读到会先紧张，而不是放松。 */
  it('胎教两段不出现触发身材与时间焦虑的词', function () {
    const bad = ['瘦', '胖', '来不及', '抢', '节食', '肿', '迷路', '找不到路'];
    storiesOf('P0')
      .concat(storiesOf('P1'))
      .forEach(function (s) {
        const t = s.paras.join('') + s.title;
        bad.forEach(function (w) {
          expect(t.indexOf(w)).toBe(-1);
        });
      });
  });

  /* 身体红线：孕妇不碰明火、不用刀、不用针、不提重物、不蹲、不泡过热的水。
     逐篇钉死重写前后的差别 —— 只查关键词，以后怎么改都不会把「妈妈拿刀」写回来。 */
  it('重写过的篇目不再出现原来的红线词', function () {
    const cases: [string, string[]][] = [
      ['p0-cloud', ['屋子里的宝宝']],
      ['p0-milk', ['你要喝掉它吗', '妈妈听见了']],
      ['p0-warm', ['你看着它']],
      ['p0-moon', ['瘦', '胖']],
      ['p0-clock', ['来不及', '急也没有用']],
      ['p0-fish', ['抢', '吃一点点就够了']],
      ['p0-leaf', ['该回家了', '大地妈妈', '新的小叶子']],
      ['p0-lamp', ['最后一个人']],
      ['p0-heart', ['很响']],
      ['p0-candle', ['蜡烛', '火苗', '挪近']],
      ['p0-lantern', ['蜡烛', '吹灭']],
      ['p0-kettle', ['在火上', '把火关了']],
      ['p0-float', ['坐进去', '蹬']],
      ['p0-washer', ['洗衣粉', '妈妈站起来']],
      ['p0-garden', ['妈妈拿着喷壶', '妈妈蹲下来']],
      ['p0-feather', ['落进了一个人的梦里']],
      ['p0-quilt', ['拍了拍被子', '灰尘']],
      ['p0-appleseed', ['她拿刀']],
      ['p0-bread', ['一刀切下去']],
      ['p0-peach', ['手指放进嘴里']],
      ['p1-puddle', ['踩', '雨鞋']],
      ['p1-flour-map', ['面粉', '擀面杖', '我小时候']],
      ['p1-upstairs-piano', ['切菜', '刀落在']],
      ['p1-tiny-shelf', ['我把自己的书']],
      ['p1-slow-elevator', ['剥开一只橘子', '搬家的人']],
      ['p1-unclaimed-scarf', ['小男孩', '蹲下来']],
      ['p1-sewing', ['妈妈坐在窗边缝']],
      ['p1-soup', ['妈妈把火关小', '她把热汤']],
      ['p1-bear', ['就一口', '睡了整整一个冬天']],
      ['p1-snow', ['舌头上', '冻僵']],
      ['p1-rabbit', ['不能睡', '我要等天亮']],
      ['p1-kite', ['都害怕', '往下掉']],
      ['p1-bath', ['先是凉的']],
      ['p1-boat', ['我会不会沉']],
      ['p1-bird', ['也可能不来了']],
      ['p1-cookie', ['倒进嘴里']],
      ['p1-apple', ['她拿刀']],
      ['p1-hands', ['有一点肿', '有点酸']],
      ['p1-ant', ['找不到路']],
    ];
    cases.forEach(function (c) {
      const s = storyById(c[0]);
      expect(s).toBeTruthy();
      const t = s ? s.paras.join('') : '';
      c[1].forEach(function (w) {
        expect(t.indexOf(w)).toBe(-1);
      });
    });
  });

  /* 韵文档（id 以 p0-r- 开头）的硬口径。
     依据：Hepper & Shahidullah 的胎心反应数据 —— 27 周时 96% 的胎儿对 250/500 Hz
     有反应，对 1000 Hz 与 3000 Hz 无一例有反应（那要到 33 / 35 周）。也就是说 P0 段
     只有低频的音高轮廓和节奏传得进去，高频拟声念了也是白念。 */
  it('胎教韵文只用低频拟声，且一律对着「你」念', function () {
    const high = ['叮', '啾', '滴答', '铛', '铃', '嘀'];
    const list = storiesOf('P0').filter(function (s) {
      return s.id.indexOf('p0-r-') === 0;
    });
    expect(list.length).toBeGreaterThanOrEqual(10);
    list.forEach(function (s) {
      const t = s.paras.join('') + s.title;
      high.forEach(function (w) {
        expect(t.indexOf(w)).toBe(-1);
      });
      expect(/你/.test(t)).toBe(true);
      expect(/我(?!们)/.test(t)).toBe(false);
    });
  });

  /* P1 韵文档（id 以 p1-r- 开头）：古诗 / 对韵 / 原创童谣共用同一套口径。
     P1 段胎儿听觉已经接近新生儿，高频拟声的限制放宽不了多少 —— 仍然统一不用，
     省得念的人一边念一边担心「这个字宝宝听不听得见」。 */
  it('P1 韵文同样只用低频拟声，且一律对着「你」念', function () {
    const high = ['叮', '啾', '滴答', '铛', '铃', '嘀'];
    const list = storiesOf('P1').filter(function (s) {
      return s.id.indexOf('p1-r-') === 0;
    });
    expect(list.length).toBe(10);
    list.forEach(function (s) {
      const t = s.paras.join('') + s.title;
      high.forEach(function (w) {
        expect(t.indexOf(w)).toBe(-1);
      });
      expect(/你/.test(t)).toBe(true);
      expect(/我(?!们)/.test(t)).toBe(false);
    });
  });
});

/* 2026-12-30 胎教两段每篇补的两个栏目：胎教方向（一句写这篇在练什么）+
   妈妈想对你说（一句直接对宝宝说的话）。内容在 tales/taijiao.ts，按 id 挂到每篇上。 */
describe('胎教两栏目', function () {
  it('胎教两段 142 篇每篇都有胎教方向与妈妈想对你说，且长度在对的区间里', function () {
    const all = storiesOf('P0').concat(storiesOf('P1'));
    expect(all.length).toBe(142);
    all.forEach(function (s) {
      expect(s.direction).toBeTruthy();
      expect(s.toBaby).toBeTruthy();
      const d = s.direction || '';
      const b = s.toBaby || '';
      expect(d.length).toBeGreaterThanOrEqual(10);
      expect(d.length).toBeLessThanOrEqual(32);
      expect(b.length).toBeGreaterThanOrEqual(20);
      expect(b.length).toBeLessThanOrEqual(80);
      /* 是「对着宝宝说」的话：得喊到宝宝，不能写成第三人称旁白 */
      expect(/你|宝宝/.test(b)).toBe(true);
      /* 不出现单数「我」：保持「妈妈」自称，视角统一 */
      expect(/我(?!们)/.test(b)).toBe(false);
    });
  });

  it('其它六段没有这两个栏目（只有胎教两段才有）', function () {
    const others: StoryStage[] = ['B0', 'B6', 'Y1', 'Y2', 'Y3', 'LONG'];
    others.forEach(function (k) {
      storiesOf(k).forEach(function (s) {
        expect(s.direction).toBeUndefined();
        expect(s.toBaby).toBeUndefined();
      });
    });
  });

  it('两栏目不写无证据的智力宣称，也不写触发焦虑的词', function () {
    const banned = [
      '聪明',
      '智商',
      '智力',
      '识字',
      '右脑',
      '天赋',
      '英语',
      '开发大脑',
      '变聪明',
      '瘦',
      '胖',
      '来不及',
      '抢',
      '节食',
      '肿',
    ];
    storiesOf('P0')
      .concat(storiesOf('P1'))
      .forEach(function (s) {
        const t = (s.direction || '') + '|' + (s.toBaby || '');
        banned.forEach(function (w) {
          expect(t.indexOf(w)).toBe(-1);
        });
      });
  });

  it('TAIJIAO 表没有对不上篇目的孤儿条目', function () {
    const ids: Record<string, true> = {};
    STORIES.forEach(function (s) {
      ids[s.id] = true;
    });
    Object.keys(TAIJIAO).forEach(function (id) {
      expect(ids[id]).toBe(true);
    });
    expect(Object.keys(TAIJIAO).length).toBe(142);
  });
});

/* 来源（原创 / 改编）是从 from 推出来的筛选维度：不另存字段，
   但分成两类后的篇数、每段的分布都钉死，防止以后补写时把 from 写歪。 */
describe('故事来源', function () {
  it('只有原创与改编两类', function () {
    expect(STORY_ORIGINS).toEqual(['原创', '改编']);
  });

  it('originOf：以「原创」开头算原创，其余算改编', function () {
    expect(originOf('原创')).toBe('原创');
    expect(originOf(' 原创 ')).toBe('原创');
    expect(originOf('伊索寓言改编')).toBe('改编');
    expect(originOf('安徒生《白雪皇后》，据 Gutenberg 公有领域英译本改写')).toBe('改编');
    expect(originOf('')).toBe('改编');
  });

  it('全库 200 篇原创、47 篇改编', function () {
    const n = { 原创: 0, 改编: 0 };
    STORIES.forEach(function (s) {
      n[originOf(s.from)]++;
    });
    expect(n).toEqual({ 原创: 200, 改编: 47 });
  });

  it('每段的原创/改编分布稳定', function () {
    const dist: Record<StoryStage, [number, number]> = {
      P0: [60, 0],
      P1: [76, 6],
      B0: [16, 0],
      B6: [22, 0],
      Y1: [20, 2],
      Y2: [5, 13],
      Y3: [1, 17],
      LONG: [0, 9],
    };
    STORY_STAGES.forEach(function (sg) {
      const list = storiesOf(sg.key);
      const orig = list.filter(function (s) {
        return originOf(s.from) === '原创';
      }).length;
      expect([orig, list.length - orig]).toEqual(dist[sg.key]);
    });
  });

  it('改编篇都写明了底本，不是只有「改编」两个字', function () {
    STORIES.filter(function (s) {
      return originOf(s.from) === '改编';
    }).forEach(function (s) {
      expect(s.from.length).toBeGreaterThan(4);
    });
  });
});
