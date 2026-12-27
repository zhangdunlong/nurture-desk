import { describe, expect, it } from 'vitest';
import {
  APP_VERSION,
  cacheApplies,
  checkReleaseViaFeed,
  compareVer,
  decodeEntities,
  htmlToText,
  parseAtomLatest,
  parseExpandedAssets,
  parseVer,
  pickAndroidAsset,
  releaseApiUrl,
} from './app-update';

describe('app-update 版本比较', () => {
  it('parseVer 解析 v 前缀与预发布后缀', () => {
    expect(parseVer('v0.2.1')).toEqual([0, 2, 1]);
    expect(parseVer('0.10.0-beta.1')).toEqual([0, 10, 0]);
    expect(parseVer('东西')).toEqual([]);
  });

  it('compareVer 按数字逐段比较', () => {
    expect(compareVer('0.2.1', '0.2.0')).toBe(1);
    expect(compareVer('0.2.0', '0.2.0')).toBe(0);
    expect(compareVer('0.10.0', '0.9.9')).toBe(1);
    expect(compareVer('1.0', '1.0.0')).toBe(0);
    expect(compareVer('0.2.0', '0.2.0.1')).toBe(-1);
    expect(compareVer('', '0.2.0')).toBe(0);
  });

  it('releaseApiUrl 只认 github.com 的仓库地址', () => {
    expect(releaseApiUrl('https://github.com/acme/demo')).toBe(
      'https://api.github.com/repos/acme/demo/releases/latest'
    );
    expect(releaseApiUrl('https://github.com/acme/demo.git/')).toBe(
      'https://api.github.com/repos/acme/demo/releases/latest'
    );
    expect(releaseApiUrl('https://example.com/acme/demo')).toBe('');
    expect(releaseApiUrl('')).toBe('');
  });

  it('pickAndroidAsset 优先 universal，跳过非 APK 与非 http 地址', () => {
    const assets = [
      { name: 'NurtureDesk-0.2.1-win-setup-x64.exe', browser_download_url: 'https://example.com/a.exe', size: 1 },
      { name: 'NurtureDesk-0.2.1-android-arm64.apk', browser_download_url: 'https://example.com/arm64.apk', size: 3400000 },
      { name: 'NurtureDesk-0.2.1-android-universal.apk', browser_download_url: 'https://example.com/u.apk', size: 3500000 },
    ];
    expect(pickAndroidAsset(assets)).toEqual({
      name: 'NurtureDesk-0.2.1-android-universal.apk',
      url: 'https://example.com/u.apk',
      size: 3500000,
    });
    expect(pickAndroidAsset([{ name: 'x.apk', browser_download_url: 'ftp://x' }])).toBeNull();
    expect(pickAndroidAsset([])).toBeNull();
    expect(pickAndroidAsset(undefined)).toBeNull();
  });
});

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes from demo</title>
  <entry>
    <id>tag:github.com,2008:Repository/1/v0.2.1</id>
    <updated>2026-12-25T05:46:28Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/acme/demo/releases/tag/v0.2.1"/>
    <title>Demo v0.2.1</title>
    <content type="html">&lt;p&gt;&lt;strong&gt;新增&lt;/strong&gt;自动更新&lt;/p&gt;
&lt;ul&gt;
&lt;li&gt;Android 一键升级&lt;/li&gt;
&lt;/ul&gt;</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/1/v0.2.0</id>
    <updated>2026-12-01T00:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/acme/demo/releases/tag/v0.2.0"/>
    <title>Demo v0.2.0</title>
    <content type="html">&lt;p&gt;旧版&lt;/p&gt;</content>
  </entry>
</feed>`;

const EXPANDED = `<div class="Box">
  <ul>
    <li class="Box-row">
      <a href="/acme/demo/releases/download/v0.2.1/Demo-0.2.1-android-universal.apk" rel="nofollow" class="wb-break-all">
        <span class="text-bold">Demo-0.2.1-android-universal.apk</span>
      </a>
    </li>
    <li class="Box-row">
      <a href="/acme/demo/releases/download/v0.2.1/Demo-0.2.1-win-setup-x64.exe" rel="nofollow">
        <span class="text-bold">Demo-0.2.1-win-setup-x64.exe</span>
      </a>
    </li>
    <li class="Box-row">
      <a href="/other/repo/releases/download/v9.9.9/evil.apk" rel="nofollow"><span>evil.apk</span></a>
    </li>
  </ul>
</div>`;

describe('app-update 网页版备用通道（API 限流时）', () => {
  it('decodeEntities / htmlToText 把转义 HTML 还原成可读文本', () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &#39;d&#x2F;e&#39;')).toBe("a & b <c> 'd/e'");
    expect(htmlToText('<p>第一段</p><ul><li>条目一</li><li>条目<strong>二</strong></li></ul>')).toBe(
      '第一段\n- 条目一\n- 条目二'
    );
    expect(htmlToText('&lt;b&gt;已经转义&lt;/b&gt;')).toBe('<b>已经转义</b>');
  });

  it('parseAtomLatest 取第一条发布的 tag / 说明 / 页面地址 / 时间', () => {
    const r = parseAtomLatest(ATOM);
    expect(r).not.toBeNull();
    expect(r && r.tag).toBe('v0.2.1');
    expect(r && r.pageUrl).toBe('https://github.com/acme/demo/releases/tag/v0.2.1');
    expect(r && r.publishedAt).toBe('2026-12-25T05:46:28Z');
    expect(r && r.notes).toBe('新增自动更新\n\n- Android 一键升级');
    expect(parseAtomLatest('<feed></feed>')).toBeNull();
    expect(parseAtomLatest('')).toBeNull();
  });

  it('parseExpandedAssets 只收本仓库、该 tag 下的下载链接并去重', () => {
    const list = parseExpandedAssets(EXPANDED, 'acme/demo', 'v0.2.1');
    expect(list).toEqual([
      {
        name: 'Demo-0.2.1-android-universal.apk',
        browser_download_url: 'https://github.com/acme/demo/releases/download/v0.2.1/Demo-0.2.1-android-universal.apk',
        size: 0,
      },
      {
        name: 'Demo-0.2.1-win-setup-x64.exe',
        browser_download_url: 'https://github.com/acme/demo/releases/download/v0.2.1/Demo-0.2.1-win-setup-x64.exe',
        size: 0,
      },
    ]);
    // 用网页通道挑 APK 同样能命中 universal 包
    expect(pickAndroidAsset(list)?.name).toBe('Demo-0.2.1-android-universal.apk');
    expect(parseExpandedAssets(EXPANDED, 'acme/demo', 'v0.2.0')).toEqual([]);
  });

  it('checkReleaseViaFeed 串起 atom + 资产片段，失败时抛出可读错误', async () => {
    const calls: string[] = [];
    const ok = await checkReleaseViaFeed('https://github.com/acme/demo.git/', async (url) => {
      calls.push(url);
      if (url.endsWith('/releases.atom')) return { status: 200, body: ATOM };
      return { status: 200, body: EXPANDED };
    });
    expect(calls).toEqual([
      'https://github.com/acme/demo/releases.atom',
      'https://github.com/acme/demo/releases/expanded_assets/v0.2.1',
    ]);
    expect(ok.latest).toBe('0.2.1');
    expect(ok.notes).toBe('新增自动更新\n\n- Android 一键升级');
    expect(ok.pageUrl).toBe('https://github.com/acme/demo/releases/tag/v0.2.1');
    expect(ok.assets.map((a) => a.name)).toEqual([
      'Demo-0.2.1-android-universal.apk',
      'Demo-0.2.1-win-setup-x64.exe',
    ]);

    // 资产片段拿不到不影响版本检测
    const noAssets = await checkReleaseViaFeed('https://github.com/acme/demo', async (url) =>
      url.endsWith('/releases.atom') ? { status: 200, body: ATOM } : { status: 404, body: '' }
    );
    expect(noAssets.latest).toBe('0.2.1');
    expect(noAssets.assets).toEqual([]);

    await expect(
      checkReleaseViaFeed('https://github.com/acme/demo', async () => ({ status: 403, body: '' }))
    ).rejects.toThrow('检查更新失败（HTTP 403）');
    await expect(
      checkReleaseViaFeed('https://github.com/acme/demo', async () => ({ status: 0, body: '' }))
    ).rejects.toThrow('网络不通，稍后再试');
    await expect(
      checkReleaseViaFeed('https://example.com/acme/demo', async () => ({ status: 200, body: ATOM }))
    ).rejects.toThrow('没有内置开源仓库地址');
  });
});

describe('app-update 自动检查的缓存节流', () => {
  const T0 = 1_800_000_000_000;

  it('「已是最新」只信 30 分钟：发版后下一次打开就会重新查并提示', () => {
    const latest = { at: T0, status: 'latest' as const, latest: APP_VERSION };
    expect(cacheApplies(latest, T0 + 29 * 60 * 1000)).toBe(true);
    expect(cacheApplies(latest, T0 + 31 * 60 * 1000)).toBe(false);
    // 缓存说「已是最新」但版本对不上（App 升级过）也不作数
    expect(cacheApplies({ at: T0, status: 'latest', latest: '0.0.1' }, T0 + 1000)).toBe(false);
  });

  it('「发现新版本」保留 6 小时，版本不高于当前版本时立即失效', () => {
    const avail = { at: T0, status: 'available' as const, latest: '99.9.9' };
    expect(cacheApplies(avail, T0 + 5 * 60 * 60 * 1000)).toBe(true);
    expect(cacheApplies(avail, T0 + 7 * 60 * 60 * 1000)).toBe(false);
    expect(cacheApplies({ at: T0, status: 'available', latest: APP_VERSION }, T0 + 1000)).toBe(false);
    expect(cacheApplies(null, T0)).toBe(false);
  });
});
