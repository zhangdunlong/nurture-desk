import { describe, expect, it } from 'vitest';
import { buildInviteUrl, parseInvite } from './invite';

describe('邀请链接', () => {
  it('解析两个码', () => {
    const inv = parseInvite('?rc=ABCD2345&hc=WXYZ23');
    expect(inv).toEqual({ rc: 'ABCD2345', hc: 'WXYZ23' });
  });

  it('只有注册码时家庭码为空（新家名额）', () => {
    const inv = parseInvite('rc=ABCD2345');
    expect(inv).toEqual({ rc: 'ABCD2345', hc: '' });
  });

  it('小写、空格、连字符都能容忍', () => {
    expect(parseInvite('?rc=abcd-2345&hc=wxyz 23')).toEqual({ rc: 'ABCD2345', hc: 'WXYZ23' });
  });

  it('长度不对的码当没填，不让脏值进输入框', () => {
    expect(parseInvite('?rc=ABC&hc=TOOLONG1')).toBeNull();
  });

  it('没有码时返回 null', () => {
    expect(parseInvite('')).toBeNull();
    expect(parseInvite('?utm=abc')).toBeNull();
  });

  it('拼链接：带路径、带斜杠、带 hash 都能收拾干净', () => {
    expect(buildInviteUrl('https://app.example.com', 'ABCD2345', 'WXYZ23')).toBe(
      'https://app.example.com/?rc=ABCD2345&hc=WXYZ23',
    );
    expect(buildInviteUrl('https://app.example.com/', 'ABCD2345')).toBe(
      'https://app.example.com/?rc=ABCD2345',
    );
    expect(buildInviteUrl('https://x.cn/app?old=1', 'ABCD2345')).toBe('https://x.cn/app/?rc=ABCD2345');
  });

  it('拼完再解析能还原（闭环）', () => {
    const url = buildInviteUrl('https://app.example.com', 'ABCD2345', 'WXYZ23');
    const search = url.slice(url.indexOf('?'));
    expect(parseInvite(search)).toEqual({ rc: 'ABCD2345', hc: 'WXYZ23' });
  });
});
