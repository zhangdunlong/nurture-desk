import { describe, expect, it } from 'vitest';
import { cnToNumber, intentAllowed, normalizeVoiceText, parseVoiceText, PHASE_INTENTS } from './parse';

function one(text: string) {
  const r = parseVoiceText(text);
  expect(r.intents.length).toBe(1);
  return r.intents[0];
}

describe('语音记录解析：数字归一', () => {
  it('中文整数转阿拉伯数字', function () {
    expect(cnToNumber('十')).toBe(10);
    expect(cnToNumber('十五')).toBe(15);
    expect(cnToNumber('二十')).toBe(20);
    expect(cnToNumber('三十六')).toBe(36);
    expect(cnToNumber('一百零五')).toBe(105);
    expect(cnToNumber('两')).toBe(2);
    expect(cnToNumber('120')).toBe(120);
    expect(cnToNumber('12.5')).toBe(12.5);
  });

  it('一句话里的中文数字被换掉，全角数字与空白被清掉', function () {
    expect(normalizeVoiceText('左边喂了十分钟，右边八分钟')).toBe('左边喂了10分钟，右边8分钟');
    expect(normalizeVoiceText('　体温３６度８ ')).toBe('体温36度8');
  });
});

describe('语音记录解析：喂养', () => {
  it('左/右分钟数', function () {
    const v = one('左边喂了十分钟，右边八分钟');
    expect(v.kind).toBe('feed');
    if (v.kind === 'feed') {
      expect(v.method).toBe('breast');
      expect(v.leftMin).toBe(10);
      expect(v.rightMin).toBe(8);
      expect(v.volumeMl).toBe(0);
    }
  });

  it('只说了分钟数，记在左侧', function () {
    const v = one('喂了十五分钟');
    expect(v.kind).toBe('feed');
    if (v.kind === 'feed') {
      expect(v.leftMin).toBe(15);
      expect(v.rightMin).toBe(0);
    }
  });

  it('瓶喂毫升数', function () {
    const v = one('瓶喂九十毫升');
    expect(v.kind).toBe('feed');
    if (v.kind === 'feed') {
      expect(v.method).toBe('bottle');
      expect(v.volumeMl).toBe(90);
    }
  });

  it('既有分钟又有毫升算混合', function () {
    const v = one('左边十分钟，奶瓶喝了六十毫升');
    expect(v.kind).toBe('feed');
    if (v.kind === 'feed') {
      expect(v.method).toBe('mixed');
      expect(v.leftMin).toBe(10);
      expect(v.volumeMl).toBe(60);
    }
  });

  it('奶量离谱不认', function () {
    expect(parseVoiceText('瓶喂三千毫升').intents.length).toBe(0);
  });
});

describe('语音记录解析：尿便', () => {
  it('小便', function () {
    const v = one('换尿布，尿了');
    expect(v.kind).toBe('diaper');
    if (v.kind === 'diaper') expect(v.diaper).toBe('urine');
  });

  it('大便带颜色', function () {
    const v = one('拉了金黄色大便');
    expect(v.kind).toBe('diaper');
    if (v.kind === 'diaper') {
      expect(v.diaper).toBe('stool');
      expect(v.color).toBe('yellow');
    }
  });

  it('灰白大便要认出来（红线色）', function () {
    const v = one('大便灰白');
    expect(v.kind).toBe('diaper');
    if (v.kind === 'diaper') expect(v.color).toBe('pale');
  });

  it('没说颜色时留空，由界面让用户选', function () {
    const v = one('宝宝拉大便了');
    expect(v.kind).toBe('diaper');
    if (v.kind === 'diaper') expect(v.color).toBe('');
  });
});

describe('语音记录解析：睡眠', () => {
  it('开始与结束', function () {
    const a = one('宝宝开始睡了');
    expect(a.kind).toBe('sleep');
    if (a.kind === 'sleep') expect(a.action).toBe('start');
    const b = one('宝宝醒了');
    expect(b.kind).toBe('sleep');
    if (b.kind === 'sleep') expect(b.action).toBe('stop');
  });

  it('补记时长：半小时 / 一刻钟 / 1 小时', function () {
    const a = one('睡了半小时');
    if (a.kind === 'sleep') expect(a.min).toBe(30);
    const b = one('睡了十五分钟');
    if (b.kind === 'sleep') expect(b.min).toBe(15);
    const c = one('睡了一小时');
    if (c.kind === 'sleep') expect(c.min).toBe(60);
    const d = one('睡了一刻钟');
    if (d.kind === 'sleep') expect(d.min).toBe(15);
  });

  it('说了晚上算夜间睡眠', function () {
    const v = one('晚上睡了');
    if (v.kind === 'sleep') expect(v.sleepKind).toBe('night');
  });
});

describe('语音记录解析：体温 / 体重 / 血压', () => {
  it('体温三种写法', function () {
    const a = one('体温三十六度八');
    if (a.kind === 'temp') expect(a.tempC).toBe(36.8);
    const b = one('体温36度8');
    if (b.kind === 'temp') expect(b.tempC).toBe(36.8);
    const c = one('体温38.5度');
    if (c.kind === 'temp') expect(c.tempC).toBe(38.5);
    const d = one('体温37');
    if (d.kind === 'temp') expect(d.tempC).toBe(37);
  });

  it('体温不在 34–43 之间不认', function () {
    expect(parseVoiceText('体温88度').intents.length).toBe(0);
  });

  it('妈妈体重 / 宝宝体重分开', function () {
    const a = one('体重六十公斤');
    expect(a.kind).toBe('weight');
    if (a.kind === 'weight') expect(a.kg).toBe(60);
    const b = one('宝宝体重三千二百克');
    expect(b.kind).toBe('babyWeight');
    if (b.kind === 'babyWeight') expect(b.grams).toBe(3200);
    const c = one('宝宝体重六公斤');
    if (c.kind === 'babyWeight') expect(c.grams).toBe(6000);
  });

  it('斤要折半', function () {
    const v = one('体重一百二十斤');
    expect(v.kind).toBe('weight');
    if (v.kind === 'weight') expect(v.kg).toBe(60);
  });

  it('血压两个数', function () {
    const v = one('血压120比80');
    expect(v.kind).toBe('bp');
    if (v.kind === 'bp') {
      expect(v.sys).toBe(120);
      expect(v.dia).toBe(80);
    }
    const w = one('血压高压120低压80');
    if (w.kind === 'bp') {
      expect(w.sys).toBe(120);
      expect(w.dia).toBe(80);
    }
  });
});

describe('语音记录解析：胎动 / 宫缩 / 心情 / 恶露', () => {
  it('胎动次数', function () {
    const v = one('胎动三次');
    expect(v.kind).toBe('fetal');
    if (v.kind === 'fetal') expect(v.count).toBe(3);
    const d = one('记一下胎动');
    if (d.kind === 'fetal') expect(d.count).toBe(1);
  });

  it('宫缩开始 / 结束 / 没说清就给 toggle', function () {
    const a = one('宫缩开始');
    if (a.kind === 'contraction') expect(a.action).toBe('start');
    const b = one('宫缩结束了');
    if (b.kind === 'contraction') expect(b.action).toBe('stop');
    const c = one('宫缩');
    if (c.kind === 'contraction') expect(c.action).toBe('toggle');
  });

  it('心情', function () {
    const a = one('心情很好');
    if (a.kind === 'mood') expect(a.level).toBe(5);
    const b = one('心情很差');
    if (b.kind === 'mood') expect(b.level).toBe(1);
    const c = one('心情一般');
    if (c.kind === 'mood') expect(c.level).toBe(3);
  });

  it('恶露颜色与量', function () {
    const v = one('恶露淡粉色，量少');
    expect(v.kind).toBe('lochia');
    if (v.kind === 'lochia') {
      expect(v.color).toBe('pink');
      expect(v.amount).toBe('spot');
    }
  });
});

describe('语音记录解析：一句话多件事与听不懂', () => {
  it('喂奶 + 换尿布 一句两条', function () {
    const r = parseVoiceText('左边喂了十分钟，换了尿布');
    expect(r.intents.map(function (x) { return x.kind; })).toEqual(['feed', 'diaper']);
  });

  it('听不懂就返回空，不瞎猜', function () {
    expect(parseVoiceText('今天天气不错').intents.length).toBe(0);
    expect(parseVoiceText('').intents.length).toBe(0);
    expect(parseVoiceText('   ').intents.length).toBe(0);
  });

  it('各阶段允许的类型表', function () {
    expect(intentAllowed('fetal', 'pregnancy')).toBe(true);
    expect(intentAllowed('fetal', 'infant')).toBe(false);
    expect(intentAllowed('feed', 'infant')).toBe(true);
    expect(intentAllowed('lochia', 'postpartum')).toBe(true);
    expect(intentAllowed('lochia', 'pregnancy')).toBe(false);
    expect(PHASE_INTENTS.pregnancy).toContain('contraction');
  });
});
