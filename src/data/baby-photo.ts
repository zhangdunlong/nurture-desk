/**
 * 首页「宝宝照片」：出生后（产褥期 / 婴儿期）把首页阶段卡上的橙瓣小兔换成自己的宝宝照片。
 *
 * 为什么只存本机、不进档案：
 *  - 照片是几万到几十万字符的 data URL，塞进 profile 会跟着账号同步推给服务端，
 *    每次保存档案都带上一大坨图片，还会在其它设备上悄悄覆盖；
 *  - 这是「自己首页看着高兴」的一张图，不是家里共用的记录，放本机 IndexedDB 的 kv 里最省事。
 *
 * 存之前一律裁成正方形再压 JPEG（默认 512 边）：
 *  - 首页那张卡上的照片框就是方的，先裁好就不用管用户选的是横图还是竖图；
 *  - 体积控制在 36 万字符以内，kv 一行读写不卡。
 * 解码优先 createImageBitmap 并声明 from-image，手机竖拍带 EXIF 旋转标记也不会躺倒；
 * 老内核不认参数就退回 <img>。
 */
import { readAll, write } from './db';

export const BABY_PHOTO_KEY = 'nd_baby_photo_v1';
export const BABY_PHOTO_EDGE = 512;
export const BABY_PHOTO_MAX_CHARS = 360000;

const PHOTO_RE = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;

/** 收敛照片数据：只认 data:image 的 base64 图片，且不超过长度上限；其余返回空串 */
export function cleanBabyPhoto(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > BABY_PHOTO_MAX_CHARS || !PHOTO_RE.test(s)) return '';
  return s;
}

/** 多宝宝时按宝宝 id 分开存；单宝宝（没有 babies 列表）统一存 main */
export function babyPhotoKey(babyId: string | null | undefined): string {
  const id = String(babyId || '').trim();
  return id ? id : 'main';
}

/* ------------------------------------------------------------------ *
 *  图片压缩
 * ------------------------------------------------------------------ */

type Src = { img: CanvasImageSource; w: number; h: number };

function loadEl(file: Blob): Promise<HTMLImageElement> {
  return new Promise(function (resolve, reject) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error('解不开'));
    };
    img.src = url;
  });
}

async function decode(file: Blob): Promise<Src> {
  const w = window as unknown as {
    createImageBitmap?: (b: Blob, o?: { imageOrientation?: string }) => Promise<ImageBitmap>;
  };
  if (typeof w.createImageBitmap === 'function') {
    try {
      const bmp = await w.createImageBitmap(file, { imageOrientation: 'from-image' });
      if (bmp.width && bmp.height) return { img: bmp, w: bmp.width, h: bmp.height };
    } catch (e) {
      /* 参数不支持或这张图内核解不了 → 走 <img> 再试一次 */
    }
  }
  const el = await loadEl(file);
  if (!el.naturalWidth || !el.naturalHeight) throw new Error('解不开');
  return { img: el, w: el.naturalWidth, h: el.naturalHeight };
}

/** 居中裁成正方形再缩到 edge 边，铺白底转 JPEG（带透明的 PNG 不会变黑底） */
function renderSquare(src: Src, edge: number, q: number): string {
  const side = Math.max(1, Math.min(src.w, src.h));
  const sx = Math.max(0, Math.round((src.w - side) / 2));
  const sy = Math.max(0, Math.round((src.h - side) / 2));
  const out = Math.max(1, Math.min(edge, side));
  const cv = document.createElement('canvas');
  cv.width = out;
  cv.height = out;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('画布不可用');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out, out);
  ctx.drawImage(src.img, sx, sy, side, side, 0, 0, out, out);
  return cv.toDataURL('image/jpeg', q);
}

/** 把一张本地图片压成适合首页头像的方形 data URL；压不到上限以内就抛人话错误 */
export async function fileToBabyPhotoDataUrl(file: File): Promise<string> {
  if (!file || (file.type && file.type.indexOf('image/') !== 0)) {
    throw new Error('只能选图片文件（JPG / PNG / WebP）');
  }
  let src: Src;
  try {
    src = await decode(file);
  } catch (e) {
    throw new Error('这张图浏览器解不开，换一张 JPG 或 PNG 试试');
  }
  const tries = [
    { edge: BABY_PHOTO_EDGE, q: 0.82 },
    { edge: BABY_PHOTO_EDGE, q: 0.68 },
    { edge: 384, q: 0.72 },
    { edge: 320, q: 0.66 },
  ];
  for (let i = 0; i < tries.length; i++) {
    const url = renderSquare(src, tries[i].edge, tries[i].q);
    if (url.length <= BABY_PHOTO_MAX_CHARS) return url;
  }
  throw new Error('图片压完还是太大，换一张小一点的图试试');
}

/* ------------------------------------------------------------------ *
 *  本机存取（IndexedDB kv 一行：{ key: 'baby_photo', value: { [key]: dataUrl } }）
 * ------------------------------------------------------------------ */

let cache: Record<string, string> | null = null;
let loading: Promise<void> | null = null;
const listeners: Array<() => void> = [];

function emit(): void {
  listeners.slice().forEach(function (fn) {
    try {
      fn();
    } catch (e) {
      // 单个订阅者出错不影响其他订阅者
    }
  });
}

export function subscribeBabyPhotos(cb: () => void): () => void {
  listeners.push(cb);
  return function () {
    const i = listeners.indexOf(cb);
    if (i >= 0) listeners.splice(i, 1);
  };
}

/** 同步读内存缓存（还没 load 过就是空串，界面先显示默认插画） */
export function cachedBabyPhoto(key: string): string {
  if (!cache) return '';
  return cleanBabyPhoto(cache[key]);
}

/** 从 IndexedDB 读一次（多次调用共用同一轮加载） */
export async function loadBabyPhotos(): Promise<void> {
  if (cache) return;
  if (loading) return loading;
  loading = (async function () {
    const map: Record<string, string> = {};
    try {
      const rows = await readAll<{ key: string; value: unknown }>('kv');
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.key !== BABY_PHOTO_KEY) continue;
        const v = row.value;
        if (!v || typeof v !== 'object') continue;
        const rec = v as Record<string, unknown>;
        Object.keys(rec).forEach(function (k) {
          const c = cleanBabyPhoto(rec[k]);
          if (c) map[k] = c;
        });
      }
    } catch (e) {
      // 读不到就当没有照片：界面显示默认插画，不影响其它功能
    }
    cache = map;
    emit();
  })();
  try {
    await loading;
  } finally {
    loading = null;
  }
}

export type BabyPhotoResult = { ok: boolean; error?: string };

async function persist(next: Record<string, string>): Promise<void> {
  await write('kv', { key: BABY_PHOTO_KEY, value: next });
}

/** 保存某个宝宝的照片；dataUrl 不合法或写库失败返回 ok=false 与人话原因 */
export async function saveBabyPhoto(key: string, dataUrl: string): Promise<BabyPhotoResult> {
  const k = babyPhotoKey(key);
  const clean = cleanBabyPhoto(dataUrl);
  if (!clean) return { ok: false, error: '图片数据不对，请重新选一张' };
  if (!cache) await loadBabyPhotos();
  const prev = cache || {};
  const next = Object.assign({}, prev);
  next[k] = clean;
  cache = next;
  emit();
  try {
    await persist(next);
    return { ok: true };
  } catch (e) {
    cache = prev;
    emit();
    return { ok: false, error: '本机存储空间不足，照片没有存下来，换一张小一点的图再试' };
  }
}

/** 清掉某个宝宝的照片，恢复默认插画 */
export async function removeBabyPhoto(key: string): Promise<BabyPhotoResult> {
  const k = babyPhotoKey(key);
  if (!cache) await loadBabyPhotos();
  const prev = cache || {};
  if (!prev[k]) return { ok: true };
  const next = Object.assign({}, prev);
  delete next[k];
  cache = next;
  emit();
  try {
    await persist(next);
    return { ok: true };
  } catch (e) {
    cache = prev;
    emit();
    return { ok: false, error: '照片没有清掉，请稍后再试' };
  }
}

/** 仅测试用：清掉内存缓存 */
export function resetBabyPhotoCacheForTest(): void {
  cache = null;
  loading = null;
}
