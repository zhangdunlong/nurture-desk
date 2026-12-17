/**
 * 自定义背景图：把用户选的图片压成适合当壁纸的 JPEG data URL。
 *
 * 为什么不直接存原图：
 *  - 手机相册直出 4~8MB，转成 base64 再进 IndexedDB 的 kv，一次读写就要几十 MB 内存；
 *    壁纸只需要 1600 长边，屏幕最宽也就一千出头，放大看也不会糊。
 *  - 只有 JPEG、没有透明通道：铺满屏幕的壁纸不需要透明，JPEG 体积最小。
 *
 * 解码优先 createImageBitmap 并声明 from-image：手机照片常带 EXIF 旋转标记，
 * 不解的话竖着拍的图会被存成横的。老内核不认这个参数就退回 <img>。
 * 解码/压缩失败都抛出带人话的 Error，由界面直接显示。
 */
import { IMAGE_MAX_CHARS } from './core';

export const BG_MAX_EDGE = 1600;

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

function render(src: Src, edge: number, q: number): string {
  const scale = Math.min(1, edge / Math.max(src.w, src.h));
  const w = Math.max(1, Math.round(src.w * scale));
  const h = Math.max(1, Math.round(src.h * scale));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('画布不可用');
  /* 先铺白底：带透明通道的 PNG 直接转 JPEG 会变黑底 */
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(src.img, 0, 0, w, h);
  return cv.toDataURL('image/jpeg', q);
}

/**
 * 把一张本地图片压成背景图 data URL。
 * 依次尝试几档尺寸/质量，命中 IMAGE_MAX_CHARS 以内就返回；都压不下来就抛错。
 */
export async function fileToBackgroundDataUrl(file: File): Promise<string> {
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
    { edge: BG_MAX_EDGE, q: 0.72 },
    { edge: BG_MAX_EDGE, q: 0.58 },
    { edge: 1280, q: 0.62 },
    { edge: 1024, q: 0.56 },
  ];
  for (let i = 0; i < tries.length; i++) {
    const url = render(src, tries[i].edge, tries[i].q);
    if (url.length <= IMAGE_MAX_CHARS) return url;
  }
  throw new Error('图片压完还是太大，换一张小一点的图（建议 1600 像素以内）');
}
