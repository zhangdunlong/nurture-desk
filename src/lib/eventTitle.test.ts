import { describe, expect, it } from 'vitest';
import { EVENT_LABEL, eventLabel, eventTitle } from './eventTitle';
import { PICK_ITEMS } from '../knowledge/picks';

/**
 * 这些类型都是从各页 `addEvent(...)` 里 grep 出来的实存类型。
 * 加新类型忘了配中文名，界面就会把 `nb_cord_off` 直接印在时间轴上。
 */
const REAL_TYPES = [
  'todo',
  'metric',
  'fetal_movement',
  'contraction',
  'medication',
  'node_done',
  'check_appt',
  'meal_plan',
  'meal_done',
  'nb_feed',
  'nb_pump',
  'nb_sleep',
  'nb_weight',
  'nb_temp',
  'nb_jaundice',
  'nb_vitd',
  'nb_task',
  'nb_check',
  'nb_care',
  'nb_cord_off',
  'birth_vital',
  'birth_signal',
  'birth_mood',
  'birth_lochia',
  'birth_check',
  'pp_bag',
  'pp_check',
  'growth_measure',
  'growth_mile',
  'vac_done',
  'pick',
  'pick_custom',
  'nanny_scope',
  'nanny_asked',
  'story_fav',
  'story_told',
];

describe('事件的显示名', () => {
  it('每个实存类型都有中文名', function () {
    const missing = REAL_TYPES.filter(function (t) {
      return !EVENT_LABEL[t];
    });
    expect(missing).toEqual([]);
  });

  it('未知类型退回「记录」，不把内部字符串印出来', function () {
    expect(eventLabel('whatever_new')).toBe('记录');
    const t = eventTitle({ type: 'whatever_new', payload: {} });
    expect(t).toBe('记录');
    expect(t.indexOf('_')).toBe(-1);
  });

  it('实存类型的标题里不出现 snake_case', function () {
    const bad = REAL_TYPES.filter(function (t) {
      return eventTitle({ type: t, payload: {} }).indexOf('_') >= 0;
    });
    expect(bad).toEqual([]);
  });

  it('体重、血压、血糖给具体数字', function () {
    expect(eventTitle({ type: 'metric', payload: { kind: 'weight', value: 61.5 } })).toBe('体重 61.5 kg');
    expect(eventTitle({ type: 'metric', payload: { kind: 'bp', sys: 118, dia: 76 } })).toBe('血压 118/76 mmHg');
    expect(eventTitle({ type: 'metric', payload: { kind: 'glucose', value: 4.6, f1h: 7.2, f2h: 6.1 } })).toBe(
      '血糖 空腹 4.6 · 1h 7.2 · 2h 6.1 mmol/L'
    );
  });

  it('血糖三时点缺了就不写「undefined」', function () {
    expect(eventTitle({ type: 'metric', payload: { kind: 'glucose', value: 4.6 } })).toBe('血糖 空腹 4.6 mmol/L');
  });

  it('产检节点给中文名而不是内部 id', function () {
    expect(eventTitle({ type: 'node_done', payload: { nodeId: 'nt' } })).toBe('产检节点已完成：NT 超声（颈项透明层）');
    // 查不到的 id 至少不要丢：原样带出来，总比空着强
    expect(eventTitle({ type: 'node_done', payload: { nodeId: 'unknown_node' } })).toBe('产检节点已完成：unknown_node');
  });

  it('宫缩没有间隔就不写「间隔 0」', function () {
    expect(eventTitle({ type: 'contraction', payload: { durationSec: 45 } })).toBe('宫缩 45 秒');
    expect(eventTitle({ type: 'contraction', payload: { durationSec: 45, gapMin: 6 } })).toBe('宫缩 45 秒 · 间隔 6 分钟');
  });

  it('取消预约和已预约要能区分', function () {
    expect(eventTitle({ type: 'check_appt', payload: { nodeId: 'nt', date: '' } }).indexOf('取消预约：')).toBe(0);
    expect(eventTitle({ type: 'check_appt', payload: { nodeId: 'nt', date: '2026-12-20', time: '09:30' } }).indexOf('预约：')).toBe(0);
  });

  it('喂养带毫升数；没有毫升数就是亲喂', function () {
    expect(eventTitle({ type: 'nb_feed', payload: { volumeMl: 90 } })).toBe('喂养 90 ml');
    expect(eventTitle({ type: 'nb_feed', payload: {} })).toBe('喂养 亲喂');
    expect(eventTitle({ type: 'nb_feed', payload: { volumeMl: 60 }, note: '左 10 分 / 右 8 分' })).toBe(
      '喂养 60 ml · 左 10 分 / 右 8 分'
    );
  });

  it('吸奶把左右时长与奶量并列写，不与亲喂混为一谈', function () {
    expect(eventTitle({ type: 'nb_pump', payload: { leftMin: 12, rightMin: 10, volumeMl: 80 } })).toBe(
      '吸奶 左 12 / 右 10 分 · 80 ml'
    );
    expect(eventTitle({ type: 'nb_pump', payload: {} })).toBe('吸奶');
  });

  it('睡眠用保存时算好的分钟数，不现场重算', function () {
    expect(eventTitle({ type: 'nb_sleep', payload: { kind: 'nap', min: 45 } })).toBe('小睡 45 分钟');
    expect(eventTitle({ type: 'nb_sleep', payload: { kind: 'night', min: 480 } })).toBe('夜间睡眠 480 分钟');
    expect(eventTitle({ type: 'nb_sleep', payload: {} })).toBe('小睡');
  });

  it('只有类型名 + 备注的类型也带得出备注', function () {
    expect(eventTitle({ type: 'growth_mile', payload: {}, note: '发育标志自查' })).toBe('发育里程碑：发育标志自查');
    expect(eventTitle({ type: 'meal_plan', payload: {} })).toBe('月子餐计划');
  });

  it('选品勾选写出条目名，记了价格再带金额', function () {
    const it = PICK_ITEMS.filter(function (x) {
      return x.need === 'must';
    })[0];
    expect(eventTitle({ type: 'pick', payload: { itemId: it.id } })).toBe('已备：' + it.name);
    expect(eventTitle({ type: 'pick', payload: { itemId: it.id, priceFen: 12850 } })).toBe('已备：' + it.name + ' ¥128.50');
    expect(eventTitle({ type: 'pick', payload: { itemId: 'nope' } })).toBe('选品清单');
    expect(eventTitle({ type: 'pick', payload: {} })).toBe('选品清单');
  });

  it('自选采购写出名字、买没买、记了价就带金额', function () {
    expect(eventTitle({ type: 'pick_custom', payload: { name: '出院帽子', bought: true, priceFen: 4590 } })).toBe(
      '出院帽子 · 已买 ¥45.90'
    );
    expect(eventTitle({ type: 'pick_custom', payload: { name: '出院帽子', bought: false } })).toBe('出院帽子 · 待买');
    expect(eventTitle({ type: 'pick_custom', payload: {} })).toBe('自选采购 · 待买');
  });
});
