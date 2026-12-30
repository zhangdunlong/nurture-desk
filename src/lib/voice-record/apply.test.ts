import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(function () {
  return {
    addEvent: vi.fn(),
    eventsOf: vi.fn(function () {
      return [];
    }),
  };
});

vi.mock('../../data/store', function () {
  return {
    addEvent: mocks.addEvent,
    eventsOf: mocks.eventsOf,
  };
});

import { applyVoiceIntent, type VoiceApplyCtx } from './apply';
import { parseVoiceText, type VoiceIntent } from './parse';
import { nowISO } from '../date';

function first(text: string): VoiceIntent {
  const r = parseVoiceText(text);
  expect(r.intents.length).toBe(1);
  return r.intents[0];
}

const TODAY = '2026-12-06';
const NOW = new Date('2026-12-06T10:00:00').getTime();

function ctx(patch?: Partial<VoiceApplyCtx>): VoiceApplyCtx {
  return Object.assign(
    {
      nowMs: NOW,
      today: TODAY,
      contractionStartMs: null,
      sleepStartAt: null,
    },
    patch || {}
  );
}

function lastCall(): unknown[] {
  const calls = mocks.addEvent.mock.calls;
  return calls[calls.length - 1] as unknown[];
}

beforeEach(function () {
  mocks.addEvent.mockReset();
  mocks.eventsOf.mockReset();
  mocks.eventsOf.mockImplementation(function () {
    return [];
  });
  mocks.addEvent.mockImplementation(async function (
    type: string,
    payload: Record<string, unknown>,
    at?: string,
    note?: string,
    endAt?: string
  ) {
    return { id: 'ev1', type: type, payload: payload, at: at, note: note, endAt: endAt };
  });
});

describe('语音意图写库：与快捷面板同口径', function () {
  it('亲喂走 buildFeedPayload：字段与面板一致', async function () {
    const out = await applyVoiceIntent(first('左边喂了十分钟'), ctx());
    expect(out.status).toBe('saved');
    const call = lastCall();
    expect(call[0]).toBe('nb_feed');
    const payload = call[1] as Record<string, unknown>;
    expect(payload.method).toBe('breast');
    expect(payload.side).toBe('L');
    expect(payload.leftMin).toBe(10);
    expect(payload.rightMin).toBe(0);
    expect(payload.burped).toBe(false);
    expect(payload.latch).toBe('good');
    expect(call[3]).toBe('左 10 分 / 右 0 分');
  });

  it('瓶喂：method=formula 且带 volumeMl', async function () {
    const out = await applyVoiceIntent(first('瓶喂九十毫升'), ctx());
    expect(out.status).toBe('saved');
    const payload = lastCall()[1] as Record<string, unknown>;
    expect(payload.method).toBe('formula');
    expect(payload.volumeMl).toBe(90);
  });

  it('大便没说颜色不猜，返回可读原因且不写库', async function () {
    const out = await applyVoiceIntent(first('宝宝拉大便了'), ctx());
    expect(out.status).toBe('error');
    if (out.status === 'error') expect(out.error).toContain('颜色');
    expect(mocks.addEvent).not.toHaveBeenCalled();
  });

  it('小便写 nb_diaper urine', async function () {
    const out = await applyVoiceIntent(first('换尿布，尿了'), ctx());
    expect(out.status).toBe('saved');
    expect(lastCall()[0]).toBe('nb_diaper');
    expect(lastCall()[1]).toEqual({ kind: 'urine', wet: true });
  });

  it('只读成员 / 游客（addEvent 返回空 id）给出说明而不是已保存', async function () {
    mocks.addEvent.mockImplementation(async function () {
      return { id: '' };
    });
    const out = await applyVoiceIntent(first('体温36.8度'), ctx());
    expect(out.status).toBe('error');
    if (out.status === 'error') expect(out.error).toContain('只读');
  });

  it('体重 / 血压按真实今天记（与 MetricForm 同口径）', async function () {
    const w = await applyVoiceIntent(first('体重六十公斤'), ctx());
    expect(w.status).toBe('saved');
    expect(lastCall()[0]).toBe('metric');
    expect(lastCall()[1]).toEqual({ kind: 'weight', value: 60 });
    expect(lastCall()[2]).toBe(TODAY);

    const bp = await applyVoiceIntent(first('血压120比80'), ctx());
    expect(bp.status).toBe('saved');
    expect(lastCall()[1]).toEqual({ kind: 'bp', sys: 120, dia: 80 });
    expect(lastCall()[2]).toBe(TODAY);
  });

  it('体温 / 心情 / 恶露 / 宝宝体重 / 胎动', async function () {
    const t = await applyVoiceIntent(first('体温三十六度八'), ctx());
    expect(t.status).toBe('saved');
    expect(lastCall()[0]).toBe('birth_vital');
    expect(lastCall()[1]).toEqual({ tempC: 36.8 });

    const m = await applyVoiceIntent(first('心情不错'), ctx());
    expect(m.status).toBe('saved');
    expect(lastCall()[0]).toBe('birth_mood');
    expect(lastCall()[1]).toEqual({ level: 4 });

    const l = await applyVoiceIntent(first('恶露淡粉色，量少'), ctx());
    expect(l.status).toBe('saved');
    expect(lastCall()[0]).toBe('birth_lochia');
    expect(lastCall()[1]).toEqual({ color: 'pink', amount: 'spot' });

    const bw = await applyVoiceIntent(first('宝宝体重三千二百克'), ctx());
    expect(bw.status).toBe('saved');
    expect(lastCall()[0]).toBe('nb_weight');
    expect(lastCall()[1]).toEqual({ grams: 3200, device: 'home' });

    const f = await applyVoiceIntent(first('胎动三次'), ctx());
    expect(f.status).toBe('saved');
    expect(lastCall()[0]).toBe('fetal_movement');
    const fp = lastCall()[1] as Record<string, unknown>;
    expect(fp.count).toBe(3);
    expect(fp.effective).toBe(3);
  });
});

describe('语音意图写库：计时类动作', function () {
  it('睡眠开始只返回 started，不写库；已在计时时拒绝', async function () {
    const a = await applyVoiceIntent(first('宝宝开始睡了'), ctx());
    expect(a.status).toBe('started');
    expect(mocks.addEvent).not.toHaveBeenCalled();

    const b = await applyVoiceIntent(first('宝宝开始睡了'), ctx({ sleepStartAt: new Date(NOW - 600000).toISOString(), sleepKind: 'nap' }));
    expect(b.status).toBe('error');
  });

  it('睡眠结束：按草稿开始时刻算分钟并清掉计时', async function () {
    const startAt = nowISO(NOW - 30 * 60000);
    const out = await applyVoiceIntent(first('宝宝醒了'), ctx({ sleepStartAt: startAt, sleepKind: 'nap' }));
    expect(out.status).toBe('saved');
    if (out.status === 'saved') {
      expect(out.clearSleep).toBe(true);
      expect(out.label).toContain('30 分钟');
    }
    const call = lastCall();
    expect(call[0]).toBe('nb_sleep');
    expect(call[1]).toEqual({ kind: 'nap', min: 30 });
    expect(call[2]).toBe(startAt);
  });

  it('睡眠补记：结束是现在，开始往前推 min 分钟', async function () {
    const out = await applyVoiceIntent(first('睡了半小时'), ctx());
    expect(out.status).toBe('saved');
    const call = lastCall();
    expect(call[1]).toEqual({ kind: 'nap', min: 30 });
    expect(call[2]).toBe(nowISO(NOW - 30 * 60000));
  });

  it('宫缩开始 / 没在计时却说结束 / toggle 按草稿判断', async function () {
    const s = await applyVoiceIntent(first('宫缩开始'), ctx());
    expect(s.status).toBe('started');

    const bad = await applyVoiceIntent(first('宫缩结束了'), ctx());
    expect(bad.status).toBe('error');

    const startMs = NOW - 90000;
    const out = await applyVoiceIntent(first('宫缩'), ctx({ contractionStartMs: startMs }));
    expect(out.status).toBe('saved');
    if (out.status === 'saved') {
      expect(out.clearContraction).toBe(true);
      expect(out.label).toContain('1 分 30 秒');
    }
    const call = lastCall();
    expect(call[0]).toBe('contraction');
    const payload = call[1] as Record<string, unknown>;
    expect(payload.durationSec).toBe(90);
    expect(call[2]).toBe(nowISO(startMs));
    expect(call[4]).toBe(nowISO(NOW));
  });

  it('toggle 在没有计时时是开始', async function () {
    const out = await applyVoiceIntent(first('宫缩'), ctx());
    expect(out.status).toBe('started');
  });
});
