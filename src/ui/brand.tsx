/**
 * 品牌展示小件：侧栏 / 登录页 / 介绍页 / 建档页共用的图标块与名称。
 * 图标块有自定义图片就铺图（方形裁切、铺满、圆角继承容器），没有就显示「育」。
 */
import { resolveBrand, type BrandScope } from '../lib/brand/core';

export function BrandMark({ scope, className }: { scope: BrandScope; className: string }) {
  const r = resolveBrand(scope);
  if (r.image) {
    return (
      <div className={className} data-brand-mark="img">
        <img className="brand-mark__img" src={r.image} alt="" draggable={false} />
      </div>
    );
  }
  return (
    <div className={className} data-brand-mark="letter">
      育
    </div>
  );
}

export function BrandName({ scope, className }: { scope: BrandScope; className: string }) {
  const r = resolveBrand(scope);
  return (
    <div className={className} data-brand-name="1">
      {r.name}
    </div>
  );
}
