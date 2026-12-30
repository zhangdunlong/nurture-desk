import { describe, expect, it } from 'vitest';
import { BABY_PHOTO_MAX_CHARS, babyPhotoKey, cleanBabyPhoto } from './baby-photo';
import { nativeSpeechError, speechShell } from './speech';

describe('宝宝照片数据校验', function () {
  it('只认 data:image 的 base64 图片，且不超过长度上限', function () {
    expect(cleanBabyPhoto('data:image/jpeg;base64,AAAA')).toBe('data:image/jpeg;base64,AAAA');
    expect(cleanBabyPhoto('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(cleanBabyPhoto('https://example.com/a.jpg')).toBe('');
    expect(cleanBabyPhoto('data:text/html;base64,AAAA')).toBe('');
    expect(cleanBabyPhoto('data:image/jpeg;base64,AA AA')).toBe('');
    expect(cleanBabyPhoto(null)).toBe('');
    expect(cleanBabyPhoto(123)).toBe('');
    const tooBig = 'data:image/jpeg;base64,' + new Array(BABY_PHOTO_MAX_CHARS).join('A');
    expect(tooBig.length).toBeGreaterThan(BABY_PHOTO_MAX_CHARS);
    expect(cleanBabyPhoto(tooBig)).toBe('');
  });

  it('单宝宝统一存 main，多宝宝按 id 分开', function () {
    expect(babyPhotoKey('')).toBe('main');
    expect(babyPhotoKey(null)).toBe('main');
    expect(babyPhotoKey(undefined)).toBe('main');
    expect(babyPhotoKey('  ')).toBe('main');
    expect(babyPhotoKey('baby_1')).toBe('baby_1');
  });
});

describe('语音识别环境与错误文案', function () {
  it('没有 window 的环境（单测 / 非浏览器）判为不支持，不抛异常', function () {
    expect(speechShell()).toBe('none');
  });

  it('原生错误码翻成人话，未知码有兜底', function () {
    expect(nativeSpeechError(6)).toContain('没有听到声音');
    expect(nativeSpeechError(7)).toContain('没听清');
    expect(nativeSpeechError(9)).toContain('权限');
    expect(nativeSpeechError(5)).toContain('系统语音服务');
    expect(nativeSpeechError(2)).toContain('连不上服务');
    expect(nativeSpeechError(999)).toContain('没有成功');
  });
});
