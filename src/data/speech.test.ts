import { describe, expect, it } from 'vitest';
import { NO_SPEECH_MSG, normalizeNativeStatus, openMicSettings, speechStatus, webSpeechErrorText } from './speech';

describe('原生语音状态归一', function () {
  it('有内置离线模型时优先走离线引擎，没有离线模型才看系统引擎', function () {
    expect(normalizeNativeStatus({ permission: 'granted', system: true, offline: true }).engine).toBe('android-offline');
    expect(normalizeNativeStatus({ permission: 'granted', system: false, offline: true }).engine).toBe('android-offline');
    expect(normalizeNativeStatus({ permission: 'granted', system: true, offline: false }).engine).toBe('android-system');
    expect(normalizeNativeStatus({ permission: 'granted', system: false, offline: false }).engine).toBe('none');
  });

  it('权限四档原样保留，未知值落回 unknown', function () {
    expect(normalizeNativeStatus({ permission: 'granted' }).permission).toBe('granted');
    expect(normalizeNativeStatus({ permission: 'prompt' }).permission).toBe('prompt');
    expect(normalizeNativeStatus({ permission: 'denied' }).permission).toBe('denied');
    expect(normalizeNativeStatus({ permission: 'blocked' }).permission).toBe('blocked');
    expect(normalizeNativeStatus({ permission: 'weird' }).permission).toBe('unknown');
    expect(normalizeNativeStatus(null).permission).toBe('unknown');
    expect(normalizeNativeStatus(undefined).permission).toBe('unknown');
  });

  it('老版本插件没返回 offline 字段时，仍按离线引擎可用处理', function () {
    const s = normalizeNativeStatus({ permission: 'prompt', system: false });
    expect(s.shell).toBe('android');
    expect(s.engine).toBe('android-offline');
    expect(s.offline).toBe(true);
    expect(s.modelReady).toBe(false);
  });

  it('模型是否预热好能透传出来', function () {
    expect(normalizeNativeStatus({ permission: 'granted', offline: true, modelReady: true }).modelReady).toBe(true);
  });
});

describe('非浏览器环境不抛异常', function () {
  it('speechStatus 判为不可用', async function () {
    const s = await speechStatus();
    expect(s.shell).toBe('none');
    expect(s.engine).toBe('none');
  });

  it('openMicSettings 返回 false（只在 Android 壳里生效）', async function () {
    expect(await openMicSettings()).toBe(false);
  });
});

describe('浏览器没有可用识别时直接提示请用 Android 应用', function () {
  it('统一文案包含「请用 Android 应用」', function () {
    expect(NO_SPEECH_MSG).toContain('请用 Android 应用');
  });

  it('没权限 / 服务不可用 / 连不上 / 未知错误都按不可用处理', function () {
    const cases = ['not-allowed', 'service-not-allowed', 'network', 'bad-grammar', '', undefined];
    for (const c of cases) {
      expect(webSpeechErrorText(c)).toBe(NO_SPEECH_MSG);
    }
  });

  it('没听到声音与主动取消保留各自的文案', function () {
    expect(webSpeechErrorText('no-speech')).toContain('没有听到声音');
    expect(webSpeechErrorText('aborted')).toBe('');
    expect(webSpeechErrorText('audio-capture')).toContain('麦克风');
  });
});
