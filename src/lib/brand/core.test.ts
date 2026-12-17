import { describe, expect, it } from 'vitest';
import {
  BRAND_DEFAULT_MARK,
  BRAND_DEFAULT_NAME,
  BRAND_DEFAULT_TITLE,
  BRAND_IMAGE_MAX_CHARS,
  BRAND_NAME_MAX,
  adoptLocalBrand,
  brandDocumentTitle,
  brandNameError,
  brandScopeOf,
  brandSummary,
  brandUserKey,
  cleanBrand,
  cleanBrandImage,
  cleanBrandName,
  cleanBrandScope,
  emptyBrand,
  isDefaultBrand,
  resolveBrand,
} from './core';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const WEBP = 'data:image/webp;base64,UklGRhIAAABXRUJQ';

describe('品牌名称与图标：纯函数层', () => {
  it('默认常量', () => {
    expect(BRAND_DEFAULT_NAME).toBe('暖橙育儿台');
    expect(BRAND_DEFAULT_MARK).toBe('育');
    expect(BRAND_DEFAULT_TITLE).toBe('暖橙育儿工作台');
    expect(BRAND_NAME_MAX).toBe(12);
    expect(BRAND_IMAGE_MAX_CHARS).toBe(240000);
  });

  it('emptyBrand 是空 users', () => {
    expect(emptyBrand()).toEqual({ users: {} });
    expect(emptyBrand()).not.toBe(emptyBrand());
  });

  it('brandUserKey：空用户走 _local', () => {
    expect(brandUserKey('mama')).toBe('mama');
    expect(brandUserKey('')).toBe('_local');
    expect(brandUserKey(null)).toBe('_local');
    expect(brandUserKey(undefined)).toBe('_local');
  });

  it('brandScopeOf：缺条目 / 空文档给稳定空对象', () => {
    const empty = brandScopeOf(null, 'mama');
    expect(empty).toEqual({});
    expect(brandScopeOf(emptyBrand(), 'mama')).toBe(empty);
    expect(brandScopeOf({ users: { mama: { name: '小满家' } } }, 'mama')).toEqual({ name: '小满家' });
    expect(brandScopeOf({ users: { mama: { name: '小满家' } } }, 'baba')).toEqual({});
  });

  it('cleanBrandName：去空白、折叠空白、去控制字符', () => {
    expect(cleanBrandName('  小满家  ')).toBe('小满家');
    expect(cleanBrandName('小满   的家')).toBe('小满 的家');
    expect(cleanBrandName('小满\t的\n家')).toBe('小满 的 家');
    expect(cleanBrandName('小\u0000满\u007f家')).toBe('小 满 家');
    expect(cleanBrandName('   ')).toBe('');
    expect(cleanBrandName(null)).toBe('');
    expect(cleanBrandName(123)).toBe('');
  });

  it('cleanBrandName：按字符截 12 个（emoji 算一个）', () => {
    const twelve = '一二三四五六七八九十十一';
    expect(Array.from(twelve).length).toBe(12);
    expect(cleanBrandName(twelve + '超')).toBe(twelve);
    const emojis = '😺'.repeat(15);
    const cut = cleanBrandName(emojis);
    expect(Array.from(cut).length).toBe(12);
    expect(cut).toBe('😺'.repeat(12));
  });

  it('brandNameError：空串与 12 字内通过，超长给出具体数量', () => {
    expect(brandNameError('')).toBe('');
    expect(brandNameError('   ')).toBe('');
    expect(brandNameError('小满家')).toBe('');
    expect(brandNameError('一二三四五六七八九十十一')).toBe('');
    expect(brandNameError('😺'.repeat(12))).toBe('');
    expect(brandNameError('一二三四五六七八九十十一二')).toBe('名称最多 12 个字，现在是 13 个。');
    expect(brandNameError('😺'.repeat(13))).toBe('名称最多 12 个字，现在是 13 个。');
    /* 首尾空白不算字数 */
    expect(brandNameError('  一二三四五六七八九十十一  ')).toBe('');
  });

  it('cleanBrandImage：只收 jpeg/png/webp 的 base64 data URL 且不超长', () => {
    expect(cleanBrandImage(JPEG)).toBe(JPEG);
    expect(cleanBrandImage(PNG)).toBe(PNG);
    expect(cleanBrandImage(WEBP)).toBe(WEBP);
    expect(cleanBrandImage('https://example.com/a.png')).toBe('');
    expect(cleanBrandImage('data:image/gif;base64,R0lGOD')).toBe('');
    expect(cleanBrandImage('data:image/svg+xml;base64,PHN2Zz4=')).toBe('');
    expect(cleanBrandImage('data:image/jpeg;base64,')).toBe('');
    expect(cleanBrandImage('data:image/jpeg;base64,abc def')).toBe('');
    expect(cleanBrandImage('')).toBe('');
    expect(cleanBrandImage(null)).toBe('');
    expect(cleanBrandImage(123)).toBe('');
    /* 恰好到上限可用，超 1 个字符拒 */
    const head = 'data:image/jpeg;base64,';
    const atMax = head + 'A'.repeat(BRAND_IMAGE_MAX_CHARS - head.length);
    expect(atMax.length).toBe(BRAND_IMAGE_MAX_CHARS);
    expect(cleanBrandImage(atMax)).toBe(atMax);
    expect(cleanBrandImage(atMax + 'A')).toBe('');
  });

  it('cleanBrandScope：默认名不落键、空值归一为 {}、未知键丢弃', () => {
    expect(cleanBrandScope({ name: BRAND_DEFAULT_NAME })).toEqual({});
    expect(cleanBrandScope({ name: '暖橙育儿台' })).toEqual({});
    expect(cleanBrandScope({ name: '', image: '', foo: 1 })).toEqual({});
    expect(cleanBrandScope({ name: ' 小满家 ', image: JPEG, color: '#fff' })).toEqual({
      name: '小满家',
      image: JPEG,
    });
    expect(cleanBrandScope({ image: 'javascript:alert(1)' })).toEqual({});
    expect(cleanBrandScope(null)).toEqual({});
    expect(cleanBrandScope('x')).toEqual({});
  });

  it('cleanBrand：最多 100 个账号、长键丢弃、空 scope 丢弃', () => {
    expect(cleanBrand(null)).toEqual({ users: {} });
    expect(cleanBrand({ users: 'x' })).toEqual({ users: {} });
    const big: Record<string, { name?: string }> = {};
    for (let i = 0; i < 130; i++) big['u' + i] = { name: '名' + i };
    big['k'.repeat(65)] = { name: '太长键' };
    big['empty'] = { name: BRAND_DEFAULT_NAME };
    const out = cleanBrand({ users: big });
    expect(Object.keys(out.users).length).toBe(100);
    expect(out.users['u0']).toEqual({ name: '名0' });
    expect(out.users['u99']).toEqual({ name: '名99' });
    expect(out.users['u100']).toBeUndefined();
    expect(out.users['k'.repeat(65)]).toBeUndefined();
    expect(out.users['empty']).toBeUndefined();
  });

  it('resolveBrand：回落默认名与空图标，hasCustom 只在真有自定义时为真', () => {
    expect(resolveBrand({})).toEqual({ name: '暖橙育儿台', image: '', hasCustom: false });
    expect(resolveBrand(null)).toEqual({ name: '暖橙育儿台', image: '', hasCustom: false });
    expect(resolveBrand({ name: '小满家' })).toEqual({ name: '小满家', image: '', hasCustom: true });
    expect(resolveBrand({ image: JPEG })).toEqual({ name: '暖橙育儿台', image: JPEG, hasCustom: true });
    /* 传入默认名不算自定义 */
    expect(resolveBrand({ name: BRAND_DEFAULT_NAME })).toEqual({
      name: '暖橙育儿台',
      image: '',
      hasCustom: false,
    });
    expect(resolveBrand({ name: '  ', image: 'bad' })).toEqual({ name: '暖橙育儿台', image: '', hasCustom: false });
  });

  it('isDefaultBrand', () => {
    expect(isDefaultBrand({})).toBe(true);
    expect(isDefaultBrand(null)).toBe(true);
    expect(isDefaultBrand({ name: BRAND_DEFAULT_NAME })).toBe(true);
    expect(isDefaultBrand({ name: '小满家' })).toBe(false);
    expect(isDefaultBrand({ image: PNG })).toBe(false);
  });

  it('brandSummary：一句话摘要', () => {
    expect(brandSummary({})).toBe('暖橙育儿台 · 默认图标');
    expect(brandSummary({ name: '小满家' })).toBe('小满家 · 默认图标');
    expect(brandSummary({ image: PNG })).toBe('暖橙育儿台 · 自定义图标');
    expect(brandSummary({ name: '小满家', image: PNG })).toBe('小满家 · 自定义图标');
  });

  it('brandDocumentTitle：没改过名保持产品标题，自定义过用自定义名', () => {
    expect(brandDocumentTitle({})).toBe('暖橙育儿工作台');
    expect(brandDocumentTitle({ image: PNG })).toBe('暖橙育儿工作台');
    expect(brandDocumentTitle({ name: '小满家' })).toBe('小满家');
    expect(brandDocumentTitle({ name: BRAND_DEFAULT_NAME })).toBe('暖橙育儿工作台');
  });

  it('adoptLocalBrand：未登录 _local 接给登录后的第一个账号，只接一次', () => {
    /* 无 _local：不动 */
    expect(adoptLocalBrand({ users: {} }, 'mama')).toEqual({ doc: { users: {} }, changed: false });
    expect(adoptLocalBrand({ users: { mama: { name: '已有' } } }, 'mama')).toEqual({
      doc: { users: { mama: { name: '已有' } } },
      changed: false,
    });
    /* 没登录名：不动 */
    const withLocal = { users: { _local: { name: '游客家', image: PNG } } };
    expect(adoptLocalBrand(withLocal, '')).toEqual({ doc: withLocal, changed: false });
    /* 接过去：mama 得到一份，_local 删掉 */
    const adopted = adoptLocalBrand(withLocal, 'mama');
    expect(adopted.changed).toBe(true);
    expect(adopted.doc.users).toEqual({ mama: { name: '游客家', image: PNG } });
    expect(withLocal.users['_local']).toBeDefined();
    /* 已有自己条目的账号不被 _local 覆盖 */
    const both = { users: { _local: { name: '游客家' }, baba: { name: '爸爸家' } } };
    const r2 = adoptLocalBrand(both, 'baba');
    expect(r2.changed).toBe(false);
    expect(r2.doc.users['baba']).toEqual({ name: '爸爸家' });
    /* 非法 _local 清洗后为空 → 视同无 _local，直接丢弃不接 */
    const bad = adoptLocalBrand({ users: { _local: { name: BRAND_DEFAULT_NAME, image: 'bad' } } }, 'mama');
    expect(bad.changed).toBe(false);
    expect(bad.doc.users['_local']).toBeUndefined();
    expect(bad.doc.users['mama']).toBeUndefined();
  });
});
