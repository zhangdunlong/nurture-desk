/**
 * 自定义品牌图标：把用户选的图片裁成正方形并压成 256px JPEG data URL。
 *
 * 图标是正方形的（侧栏牌子 / 登录页 / 介绍页都是方框），所以按短边居中裁剪，
 * 不拉伸变形；先铺白底再转 JPEG，透明 PNG 不会变黑底。
 * 解码优先 createImageBitmap 并声明 from-image：手机照片带 EXIF 旋转也能摆正。
 */
import { BRAND_IMAGE_MAX_CHARS } from './core';

export const BRAND_EDGE = 256;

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
      /* 参数不支持或内核解不了 → 走 <img> 再试一次 */
    }
  }
  const el = await loadEl(file);
  if (!el.naturalWidth || !el.naturalHeight) throw new Error('解不开');
  return { img: el, w: el.naturalWidth, h: el.naturalHeight };
}

function render(src: Src, edge: number, q: number): string {
  /* 按短边居中裁出正方形（源图像素坐标），再缩到 edge × edge */
  const side = Math.max(1, Math.min(src.w, src.h));
  const sx = Math.max(0, (src.w - side) / 2);
  const sy = Math.max(0, (src.h - side) / 2);
  const cv = document.createElement('canvas');
  cv.width = edge;
  cv.height = edge;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('画布不可用');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, edge, edge);
  ctx.drawImage(src.img, sx, sy, side, side, 0, 0, edge, edge);
  return cv.toDataURL('image/jpeg', q);
}

/**
 * 把一张本地图片裁成方形图标 data URL。
 * 依次尝试几档质量/尺寸，命中 BRAND_IMAGE_MAX_CHARS 以内就返回；都压不下来就抛错。
 */
export async function fileToBrandDataUrl(file: File): Promise<string> {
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
    { edge: BRAND_EDGE, q: 0.86 },
    { edge: BRAND_EDGE, q: 0.72 },
    { edge: 192, q: 0.7 },
    { edge: 144, q: 0.66 },
  ];
  for (let i = 0; i < tries.length; i++) {
    const url = render(src, tries[i].edge, tries[i].q);
    if (url.length <= BRAND_IMAGE_MAX_CHARS) return url;
  }
  throw new Error('图标压完还是太大，换一张小一点的图（建议 512 像素以内）');
}
