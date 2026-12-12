import type { ReactNode } from 'react';

/**
 * 物品类比的小插图（34 个）。
 *
 * 为什么自己画，不用现成的图片素材：
 *
 * 1. **有 8 个物品在任何 emoji 集里都没有字符** —— 一粒芝麻、一颗覆盆子、一颗无花果、
 *    一颗青柠、一个木瓜、一根白萝卜、一个冬瓜、一个小南瓜。混用「现成的 + 自制的」，
 *    风格立刻不一致，而这类卡片恰恰是靠统一感才不像贴纸。
 * 2. **位图在这个尺寸上是纯浪费**。一张 120×120 的 WebP 约 8–15 KB，34 张要 300 KB 以上，
 *    而且首屏就得等它。矢量每个 0.4–0.9 KB，34 个内联进包、gzip 后不到 10 KB，
 *    不用多一个请求，离线（本机模式）也天然可用。
 * 3. **配色能跟着站内走**。物品本色去一点饱和度、叶子和高光全站同一套色，
 *    放在暖橙粉的卡片里是一体的，而不是一张外来的图。
 *
 * 画法只有一套，所以它们看起来是一家人：
 *   主体一个椭圆/圆/胶囊 → 顶部一片斜椭圆当叶子 → 左上角一块白色高光。
 * 故意只用 ellipse / circle / rect / 少量直线弧 —— 复杂贝塞尔在没有视觉反馈时最容易画歪，
 * 而「香蕉」用一条粗描边的弧比用两条贝塞尔围出来的月牙稳得多（见 banana）。
 *
 * 颜色定在这里，不成体系地散落在各个图形里会越来越乱：
 */
const LEAF = '#86B571';
const LEAF2 = '#6E9C5B';
const SHINE = '#FFFFFF';

/** 物品 key → 图形。key 与 `BabyWeek.art` 一一对应 */
export const ART: Record<string, () => ReactNode> = {
  /** 芝麻：三粒就够了，一粒画不出「芝麻」这件事 */
  sesame: () => (
    <>
      <ellipse cx="18" cy="21" rx="4.6" ry="2.6" fill="#EADCB8" transform="rotate(-22 18 21)" />
      <ellipse cx="27" cy="26" rx="4.8" ry="2.7" fill="#E2D0A8" transform="rotate(14 27 26)" />
      <ellipse cx="21" cy="32" rx="4.2" ry="2.4" fill="#EADCB8" transform="rotate(-8 21 32)" />
      <ellipse cx="16.4" cy="20" rx="1.5" ry="0.8" fill={SHINE} opacity=".5" />
    </>
  ),

  /** 小米：一根穗。颗粒成对挂着，比画一堆散点更像谷子 */
  millet: () => (
    <>
      <path d="M24 42V15" stroke="#C9A84E" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="24" cy="13" r="3" fill="#E3C374" />
      <circle cx="18.4" cy="18" r="2.8" fill="#E3C374" />
      <circle cx="29.6" cy="18" r="2.8" fill="#E3C374" />
      <circle cx="18" cy="24.5" r="2.5" fill="#DDB85F" />
      <circle cx="30" cy="24.5" r="2.5" fill="#DDB85F" />
      <circle cx="24" cy="21" r="2.7" fill="#E3C374" />
    </>
  ),

  /** 绿豆：一颗豆 + 冒出来的小白芽 */
  mungbean: () => (
    <>
      <ellipse cx="24" cy="28" rx="13.5" ry="10.5" fill="#7FA85C" transform="rotate(-12 24 28)" />
      <ellipse cx="18.5" cy="23" rx="4.4" ry="2.6" fill={SHINE} opacity=".28" transform="rotate(-12 18.5 23)" />
      <path d="M29 18.5q4-4.5 8.5-2.5" stroke="#EDEFE4" strokeWidth="2" fill="none" strokeLinecap="round" />
    </>
  ),

  /** 蓝莓：深蓝圆 + 顶上那圈星冠，是它区别于葡萄的地方 */
  blueberry: () => (
    <>
      <circle cx="24" cy="29" r="14" fill="#5C6FA8" />
      <circle cx="24" cy="16.5" r="5" fill="#4A5B92" />
      <circle cx="24" cy="12.6" r="1.7" fill="#8394C4" />
      <circle cx="20.3" cy="16.2" r="1.5" fill="#8394C4" />
      <circle cx="27.7" cy="16.2" r="1.5" fill="#8394C4" />
      <circle cx="24" cy="19.6" r="1.4" fill="#8394C4" />
      <circle cx="21" cy="24" r="4" fill={SHINE} opacity=".16" />
    </>
  ),

  /** 覆盆子：七个小子球拼成一颗聚合果，这是它和草莓最直观的区别 */
  raspberry: () => (
    <>
      <circle cx="24" cy="20" r="5.4" fill="#C0507F" />
      <circle cx="17" cy="26" r="5.2" fill="#B84A76" />
      <circle cx="31" cy="26" r="5.2" fill="#B84A76" />
      <circle cx="24" cy="27" r="5.4" fill="#C0507F" />
      <circle cx="20" cy="32.5" r="5.1" fill="#B84A76" />
      <circle cx="28" cy="32.5" r="5.1" fill="#B84A76" />
      <circle cx="24" cy="37.5" r="4.8" fill="#A84468" />
      <ellipse cx="31" cy="12" rx="6" ry="3" fill={LEAF} transform="rotate(-26 31 12)" />
      <ellipse cx="17" cy="12" rx="6" ry="3" fill={LEAF2} transform="rotate(26 17 12)" />
      <ellipse cx="20" cy="18" rx="2.4" ry="1.5" fill={SHINE} opacity=".22" />
    </>
  ),

  /** 樱桃：两颗 + 交汇的梗 + 一片叶。一颗的话会被看成小番茄 */
  cherry: () => (
    <>
      <path d="M30 14q-4 8-13 15" stroke="#7A9A4E" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      <path d="M30 14q3 7 2.5 13" stroke="#7A9A4E" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      <circle cx="16" cy="33" r="9.4" fill="#C0392B" />
      <circle cx="33" cy="31" r="8.6" fill="#A93023" />
      <circle cx="12.8" cy="30" r="3" fill={SHINE} opacity=".26" />
      <circle cx="30" cy="28" r="2.6" fill={SHINE} opacity=".2" />
      <ellipse cx="35.5" cy="10.5" rx="6.4" ry="3.2" fill={LEAF} transform="rotate(-24 35.5 10.5)" />
    </>
  ),

  /** 草莓：宽圆头 + 尖底（椭圆与三角同色拼，接缝看不出来），白籽和绿冠负责辨识 */
  strawberry: () => (
    <>
      <path d="M24 43 13.5 26h21z" fill="#E0453F" />
      <ellipse cx="24" cy="26" rx="11.4" ry="8.4" fill="#E0453F" />
      <circle cx="19.5" cy="25" r="1.2" fill="#FFF3E6" opacity=".9" />
      <circle cx="24" cy="28" r="1.2" fill="#FFF3E6" opacity=".9" />
      <circle cx="28.5" cy="25" r="1.2" fill="#FFF3E6" opacity=".9" />
      <circle cx="21.8" cy="32" r="1.2" fill="#FFF3E6" opacity=".9" />
      <circle cx="26.4" cy="34" r="1.2" fill="#FFF3E6" opacity=".9" />
      <ellipse cx="24" cy="19" rx="4" ry="2" fill={LEAF} />
      <ellipse cx="18.5" cy="20" rx="3.4" ry="1.9" fill={LEAF2} transform="rotate(24 18.5 20)" />
      <ellipse cx="29.5" cy="20" rx="3.4" ry="1.9" fill={LEAF2} transform="rotate(-24 29.5 20)" />
    </>
  ),

  /** 无花果：水滴形的果 + 一片很大的叶，叶比果更显眼是它的样子 */
  fig: () => (
    <>
      <rect x="22.6" y="8" width="2.8" height="6" rx="1.4" fill="#6E8F4A" />
      <ellipse cx="24" cy="29" rx="10.5" ry="12.5" fill="#8B5E9B" />
      <path d="M24 44c-4 0-7.5-2.5-7.5-6" stroke="#7A5089" strokeWidth="1.4" fill="none" opacity=".6" />
      <ellipse cx="34" cy="14" rx="7.5" ry="3.6" fill={LEAF} transform="rotate(-22 34 14)" />
      <path d="M28 15.5 40 12" stroke={LEAF2} strokeWidth="1" opacity=".7" />
      <ellipse cx="20" cy="25" rx="3.4" ry="5" fill={SHINE} opacity=".2" />
    </>
  ),

  /** 青柠：比柠檬更圆、绿得更黄，两端各有一个小凸起 */
  lime: () => (
    <>
      <circle cx="24" cy="27" r="14" fill="#A6C94B" />
      <ellipse cx="10.4" cy="24" rx="2.3" ry="1.7" fill="#8FB03A" />
      <ellipse cx="37.6" cy="24" rx="2.3" ry="1.7" fill="#8FB03A" />
      <ellipse cx="18.5" cy="21" rx="4.6" ry="3" fill={SHINE} opacity=".26" />
      <ellipse cx="30.5" cy="14.5" rx="5.6" ry="3" fill={LEAF} transform="rotate(-24 30.5 14.5)" />
    </>
  ),

  /** 柠檬：竖长的椭圆，两端突起 */
  lemon: () => (
    <>
      <ellipse cx="24" cy="27" rx="12.5" ry="15" fill="#F5D24B" />
      <ellipse cx="24" cy="11.2" rx="2.4" ry="1.8" fill="#E5BE3E" />
      <ellipse cx="24" cy="42.8" rx="2.4" ry="1.8" fill="#E5BE3E" />
      <ellipse cx="18.5" cy="19" rx="4.2" ry="6.5" fill={SHINE} opacity=".28" />
      <path d="M31 20q2 7 0 14" stroke="#E5BE3E" strokeWidth="1.2" fill="none" opacity=".5" />
    </>
  ),

  /** 苹果：顶上那个凹是它的签名，所以路径从中间凹下去再往两边鼓 */
  apple: () => (
    <>
      <path
        d="M24 16.5c-2.4-3.8-7.6-5-11.5-2.7C7.7 16.4 8 24 11.4 31c2.6 5.2 6 8.4 9.4 8.4 1.6 0 2.5-.7 3.2-.7s1.6.7 3.2.7c3.4 0 6.8-3.2 9.4-8.4C40 24 40.3 16.4 35.5 13.8 31.6 11.5 26.4 12.7 24 16.5z"
        fill="#D9453F"
      />
      <rect x="22.7" y="6.5" width="2.6" height="8" rx="1.3" fill="#7A5A3A" />
      <ellipse cx="31" cy="9.5" rx="6" ry="3" fill={LEAF} transform="rotate(-24 31 9.5)" />
      <ellipse cx="17" cy="24" rx="3.6" ry="6" fill={SHINE} opacity=".22" />
    </>
  ),

  /** 橙子：圆 + 表皮上那道弧（剥之前总有一条缝） */
  orange: () => (
    <>
      <circle cx="24" cy="28" r="14" fill="#F09A3C" />
      <path d="M13 21q11 7 22 0" stroke="#DD8828" strokeWidth="1.4" fill="none" opacity=".5" />
      <rect x="23" y="10" width="2.4" height="5" rx="1.2" fill="#8A6B3A" />
      <ellipse cx="30" cy="12" rx="5.4" ry="2.8" fill={LEAF} transform="rotate(-22 30 12)" />
      <ellipse cx="18" cy="23" rx="4.4" ry="3" fill={SHINE} opacity=".24" />
    </>
  ),

  /** 牛油果：外皮 + 果肉 + 核三层，切开的样子最好认 */
  avocado: () => (
    <>
      <path
        d="M24 8.5c5.5 0 7.4 8 9.4 15 2.4 8.6-1.6 17-9.4 17s-11.8-8.4-9.4-17c2-7 3.9-15 9.4-15z"
        fill="#6F9B4E"
      />
      <path
        d="M24 14.5c3.7 0 5 6.2 6.4 11.7 1.6 6-1 11.6-6.4 11.6s-8-5.6-6.4-11.6c1.4-5.5 2.7-11.7 6.4-11.7z"
        fill="#C8D96B"
      />
      <circle cx="24" cy="31" r="5.6" fill="#8A6440" />
      <circle cx="22.2" cy="29" r="1.6" fill={SHINE} opacity=".3" />
    </>
  ),

  /** 梨：上小下大，头上带梗 */
  pear: () => (
    <>
      <path
        d="M24 11c2.6 0 3.4 6.2 5.6 11.2 3 6.6-.6 14.3-5.6 14.3s-8.6-7.7-5.6-14.3C20.6 17.2 21.4 11 24 11z"
        fill="#C9D96B"
      />
      <rect x="22.9" y="4.5" width="2.4" height="7" rx="1.2" fill="#8A6B3A" />
      <ellipse cx="17.8" cy="28" rx="3.2" ry="5.6" fill={SHINE} opacity=".26" />
      <ellipse cx="30.5" cy="9" rx="4.8" ry="2.5" fill={LEAF} transform="rotate(-26 30.5 9)" />
    </>
  ),

  /** 甜椒：灯笼形 + 顶上那截蒂，两条竖沟让它不像番茄 */
  pepper: () => (
    <>
      <path
        d="M24 14c9 0 13 6.2 13 14.2 0 8-5 14.3-13 14.3s-13-6.3-13-14.3C11 20.2 15 14 24 14z"
        fill="#E0573A"
      />
      <path
        d="M18.6 17c-2 5-2 16 0 21M29.4 17c2 5 2 16 0 21"
        stroke="#C4462C"
        strokeWidth="1.5"
        fill="none"
        opacity=".45"
      />
      <path d="M24 14c-1.4-4 .6-6.6 3-6.4" stroke="#6E8F4A" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <ellipse cx="24" cy="8" rx="3.4" ry="2.2" fill={LEAF2} />
      <ellipse cx="17.4" cy="23" rx="3.2" ry="5" fill={SHINE} opacity=".22" />
    </>
  ),

  /** 番茄：扁圆 + 顶上的十字绿萼 */
  tomato: () => (
    <>
      <ellipse cx="24" cy="29" rx="15" ry="13" fill="#DE4B36" />
      <ellipse cx="18" cy="24" rx="4.6" ry="3.2" fill={SHINE} opacity=".22" />
      <ellipse cx="24" cy="17.5" rx="4.4" ry="2" fill={LEAF} />
      <ellipse cx="24" cy="17.5" rx="2" ry="4.4" fill={LEAF} />
      <ellipse cx="19.4" cy="19" rx="3.4" ry="1.8" fill={LEAF2} transform="rotate(28 19.4 19)" />
      <ellipse cx="28.6" cy="19" rx="3.4" ry="1.8" fill={LEAF2} transform="rotate(-28 28.6 19)" />
      <rect x="23" y="12.5" width="2.2" height="5" rx="1.1" fill="#6E8F4A" />
    </>
  ),

  /**
   * 香蕉：一条宽描边的弧。用两条贝塞尔围一个月牙在没有视觉反馈时几乎必然歪，
   * 而「粗弧带」本身就是香蕉的形状，怎么调都不会散架。
   */
  banana: () => (
    <>
      <path d="M13 22c0 10 9 16.5 18 13.5" stroke="#F3D34E" strokeWidth="9" fill="none" strokeLinecap="round" />
      <path d="M15.5 23c1 7.5 8 12.5 15.5 11" stroke="#FFF0B0" strokeWidth="1.8" fill="none" opacity=".75" />
      <circle cx="13" cy="22" r="1.8" fill="#8A6B3A" />
      <circle cx="31" cy="35.5" r="1.8" fill="#8A6B3A" />
    </>
  ),

  /** 胡萝卜：倒锥 + 三道横纹 + 三片叶 */
  carrot: () => (
    <>
      <ellipse cx="17.5" cy="13.5" rx="3" ry="7" fill={LEAF} transform="rotate(-22 17.5 13.5)" />
      <ellipse cx="24" cy="11" rx="3.2" ry="8" fill={LEAF2} />
      <ellipse cx="30.5" cy="13.5" rx="3" ry="7" fill={LEAF} transform="rotate(22 30.5 13.5)" />
      <path d="M24 44c-3.4-4-9-16-9-22h18c0 6-5.6 18-9 22z" fill="#EE8A3C" />
      <path
        d="M17.6 27h12.8M19.4 33h9.2M21.6 38.5h5"
        stroke="#D4742A"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity=".55"
      />
      <ellipse cx="20" cy="25" rx="2.2" ry="3.4" fill={SHINE} opacity=".22" />
    </>
  ),

  /** 木瓜：长椭圆，斜着放才像（正着放像黄瓜） */
  papaya: () => (
    <>
      <ellipse cx="24" cy="28" rx="10.5" ry="16" fill="#E8894A" transform="rotate(-10 24 28)" />
      <path d="M27 14q3 12 0 26" stroke="#D57638" strokeWidth="1.4" fill="none" opacity=".5" />
      <rect x="22.6" y="6.5" width="2.8" height="6" rx="1.4" fill="#6E8F4A" />
      <ellipse cx="19.5" cy="22" rx="3.2" ry="6.5" fill={SHINE} opacity=".24" transform="rotate(-10 19.5 22)" />
      <ellipse cx="32" cy="10.5" rx="5.2" ry="2.6" fill={LEAF} transform="rotate(-24 32 10.5)" />
    </>
  ),

  /** 芒果：一头圆一头略尖的斜椭圆 */
  mango: () => (
    <>
      <path
        d="M13.5 30c0-11 10-18.5 18-16.5 7 1.8 8.5 12 2.5 20-7 9.5-20.5 7.5-20.5-3.5z"
        fill="#F2A33C"
      />
      <ellipse cx="19" cy="24" rx="3.6" ry="5.4" fill={SHINE} opacity=".24" transform="rotate(-30 19 24)" />
      <ellipse cx="33.5" cy="11.5" rx="5" ry="2.6" fill={LEAF} transform="rotate(-26 33.5 11.5)" />
      <rect x="29" y="10" width="2.2" height="4" rx="1.1" fill="#8A6B3A" />
    </>
  ),

  /** 玉米：果身 + 一粒粒的格点 + 两侧苞叶 */
  corn: () => (
    <>
      <ellipse cx="14" cy="33" rx="4.8" ry="12" fill={LEAF2} transform="rotate(14 14 33)" />
      <ellipse cx="34" cy="33" rx="4.8" ry="12" fill={LEAF2} transform="rotate(-14 34 33)" />
      <ellipse cx="24" cy="27" rx="10.5" ry="16" fill="#F3D45E" />
      <circle cx="20" cy="16" r="1.5" fill="#E3BE3E" />
      <circle cx="24" cy="16" r="1.5" fill="#E3BE3E" />
      <circle cx="28" cy="16" r="1.5" fill="#E3BE3E" />
      <circle cx="18" cy="21" r="1.5" fill="#E3BE3E" />
      <circle cx="22" cy="21" r="1.5" fill="#E3BE3E" />
      <circle cx="26" cy="21" r="1.5" fill="#E3BE3E" />
      <circle cx="30" cy="21" r="1.5" fill="#E3BE3E" />
      <circle cx="20" cy="26" r="1.5" fill="#E3BE3E" />
      <circle cx="24" cy="26" r="1.5" fill="#E3BE3E" />
      <circle cx="28" cy="26" r="1.5" fill="#E3BE3E" />
      <circle cx="18" cy="31" r="1.5" fill="#E3BE3E" />
      <circle cx="22" cy="31" r="1.5" fill="#E3BE3E" />
      <circle cx="26" cy="31" r="1.5" fill="#E3BE3E" />
      <circle cx="30" cy="31" r="1.5" fill="#E3BE3E" />
      <circle cx="20.5" cy="36" r="1.5" fill="#E3BE3E" />
      <circle cx="27.5" cy="36" r="1.5" fill="#E3BE3E" />
      <ellipse cx="24" cy="9.5" rx="2.4" ry="4.5" fill={LEAF} />
    </>
  ),

  /** 白萝卜：白得几乎和卡片同色，所以必须有一圈浅描边，否则看不出轮廓 */
  radish: () => (
    <>
      <ellipse cx="17.5" cy="14" rx="3" ry="6.5" fill={LEAF} transform="rotate(-20 17.5 14)" />
      <ellipse cx="24" cy="12" rx="3.2" ry="7.5" fill={LEAF2} />
      <ellipse cx="30.5" cy="14" rx="3" ry="6.5" fill={LEAF} transform="rotate(20 30.5 14)" />
      <path
        d="M24 44c-2.2-4.5-10-12.5-10-19.5C14 17.5 19 13 24 13s10 4.5 10 11.5c0 7-7.8 15-10 19.5z"
        fill="#F7F7F4"
        stroke="#DEDED7"
        strokeWidth="1.3"
      />
      <ellipse cx="20" cy="24" rx="4" ry="6" fill="#ECECE6" opacity=".8" />
      <ellipse cx="26.5" cy="20" rx="2.4" ry="3.4" fill={SHINE} opacity=".9" />
    </>
  ),

  /** 黄瓜：斜放的胶囊 + 两道浅条纹 */
  cucumber: () => (
    <>
      <rect x="11" y="23" width="27" height="12" rx="6" fill="#6FA85C" transform="rotate(-32 24.5 29)" />
      <path
        d="M15 26.5 33 35M17 23 35 31.5"
        stroke="#8FBE78"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity=".7"
      />
      <circle cx="11.5" cy="32.5" r="1.6" fill="#5A8A4A" />
      <circle cx="36.5" cy="25" r="1.6" fill="#5A8A4A" />
    </>
  ),

  /** 花菜：几个圆拼成云朵状花序，下面两条绿托叶 */
  cauliflower: () => (
    <>
      <circle cx="24" cy="19" r="8.6" fill="#F1E8D0" />
      <circle cx="16.5" cy="24" r="7.6" fill="#ECE2C6" />
      <circle cx="31.5" cy="24" r="7.6" fill="#ECE2C6" />
      <circle cx="20" cy="29" r="7.2" fill="#F1E8D0" />
      <circle cx="28" cy="29" r="7.2" fill="#E7DDBE" />
      <ellipse cx="24" cy="21" rx="3" ry="2" fill={SHINE} opacity=".5" />
      <path d="M16 36q8 5 16 0" stroke="#8FB770" strokeWidth="4.4" fill="none" strokeLinecap="round" />
    </>
  ),

  /** 茄子：上细下圆、微微弯，蒂是它最容易认的部分 */
  eggplant: () => (
    <>
      <path
        d="M26 15c8 2 12 10 10.5 18.5C35 41 27 44 21.5 41 15.5 37.5 15 28 19.5 21.5 21.5 18 23.5 15 26 15z"
        fill="#7B5EA7"
      />
      <ellipse cx="21" cy="26" rx="3.6" ry="7" fill={SHINE} opacity=".18" transform="rotate(14 21 26)" />
      <ellipse cx="25.5" cy="15" rx="5.4" ry="2.4" fill={LEAF} transform="rotate(-12 25.5 15)" />
      <rect x="24.4" y="8" width="2.6" height="7" rx="1.3" fill="#6E8F4A" />
    </>
  ),

  /** 小南瓜：扁圆 + 三道竖棱（棱才是南瓜，不然是个橙子） */
  pumpkin: () => (
    <>
      <ellipse cx="24" cy="29" rx="16" ry="13" fill="#E08A3C" />
      <path
        d="M24 16c-4 3.5-4 22 0 26M16 18.5c-3.5 3.5-3.5 18.5 0 21.5M32 18.5c3.5 3.5 3.5 18.5 0 21.5"
        stroke="#C97428"
        strokeWidth="1.6"
        fill="none"
        opacity=".5"
      />
      <rect x="22.6" y="11.5" width="2.8" height="5.5" rx="1.4" fill="#8A6B3A" />
      <ellipse cx="16" cy="25" rx="3.4" ry="4.6" fill={SHINE} opacity=".2" />
    </>
  ),

  /** 大白菜：外层深绿、内层浅黄、中间一条竖脉 —— 竖着长才像白菜 */
  cabbage: () => (
    <>
      <ellipse cx="24" cy="28" rx="14.5" ry="16" fill="#A8C86A" />
      <ellipse cx="23" cy="29" rx="10.5" ry="13.5" fill="#D8E8B4" />
      <rect x="22.2" y="17" width="1.8" height="20" rx="0.9" fill="#BFD69A" />
      <ellipse cx="14" cy="37" rx="5.4" ry="8" fill="#9ABE5E" transform="rotate(22 14 37)" />
      <ellipse cx="34" cy="37" rx="5.4" ry="8" fill="#9ABE5E" transform="rotate(-22 34 37)" />
      <ellipse cx="19.5" cy="22" rx="2.6" ry="5" fill={SHINE} opacity=".4" />
    </>
  ),

  /** 菠萝：果身 + 菱形格纹 + 顶上那一丛尖叶 */
  pineapple: () => (
    <>
      <ellipse cx="19.5" cy="13" rx="2.6" ry="7" fill={LEAF2} transform="rotate(-22 19.5 13)" />
      <ellipse cx="24" cy="11" rx="2.6" ry="8" fill={LEAF} />
      <ellipse cx="28.5" cy="13" rx="2.6" ry="7" fill={LEAF2} transform="rotate(22 28.5 13)" />
      <ellipse cx="24" cy="31" rx="11.5" ry="14" fill="#E8B93B" />
      <path
        d="M15 26 33 36M15 36 33 26M18 20l12 22M30 20 18 42"
        stroke="#C99A2A"
        strokeWidth="1.2"
        opacity=".45"
      />
      <ellipse cx="19" cy="24" rx="2.6" ry="4" fill={SHINE} opacity=".26" />
    </>
  ),

  /** 冬瓜：长椭圆，表面那层白霜是它和别的瓜的区别 */
  wintermelon: () => (
    <>
      <ellipse cx="24" cy="28" rx="13" ry="16" fill="#A8C29A" />
      <ellipse cx="24" cy="23" rx="9.5" ry="9" fill={SHINE} opacity=".3" />
      <ellipse cx="24" cy="35" rx="8" ry="6" fill={SHINE} opacity=".16" />
      <rect x="22.8" y="7.5" width="2.4" height="6" rx="1.2" fill="#6E8F4A" />
      <ellipse cx="31" cy="10" rx="5" ry="2.5" fill={LEAF} transform="rotate(-24 31 10)" />
    </>
  ),

  /** 椰子：圆壳 + 三个黑点（俗称「猴脸」），这三个点是它唯一可靠的识别点 */
  coconut: () => (
    <>
      <circle cx="24" cy="28" r="15" fill="#8A6440" />
      <circle cx="24" cy="20" r="2.6" fill="#523018" />
      <circle cx="19" cy="24.5" r="2.4" fill="#523018" />
      <circle cx="29" cy="24.5" r="2.4" fill="#523018" />
      <path d="M11 33q13 9 26 0" stroke="#6E4C2E" strokeWidth="1.6" fill="none" opacity=".45" />
      <ellipse cx="17" cy="33" rx="3" ry="4.4" fill={SHINE} opacity=".14" />
    </>
  ),

  /** 哈密瓜：浅黄绿 + 网纹 */
  melon: () => (
    <>
      <ellipse cx="24" cy="28" rx="15" ry="13.5" fill="#D6E08A" />
      <path
        d="M13 22q11 8 22 0M12 30q12 7 24 0M16 18q2 14 4 20M32 18q-2 14-4 20"
        stroke="#BCC96E"
        strokeWidth="1.2"
        fill="none"
        opacity=".65"
      />
      <ellipse cx="24" cy="14" rx="2.2" ry="2.8" fill={LEAF2} />
      <ellipse cx="18" cy="23" rx="3.6" ry="2.6" fill={SHINE} opacity=".3" />
    </>
  ),

  /** 西瓜：深绿皮 + 深色条纹。整只的样子，切开的红瓤是另一个物件了 */
  watermelon: () => (
    <>
      <circle cx="24" cy="28" r="15" fill="#5E9A4E" />
      <path
        d="M12.5 22c1.5 8 1.5 14 5 20M20 14.5c2.5 8 2.5 22 4 27.5M28 14.5c-2.5 8-2.5 22-4 27.5M35.5 22c-1.5 8-1.5 14-5 20"
        stroke="#3F7A38"
        strokeWidth="2.6"
        fill="none"
        strokeLinecap="round"
      />
      <rect x="23" y="9" width="2.2" height="5" rx="1.1" fill="#6E8F4A" />
      <ellipse cx="17" cy="26" rx="3" ry="5" fill={SHINE} opacity=".16" />
    </>
  ),

  /** 莴笋：长茎 + 顶上一丛叶 */
  lettuce: () => (
    <>
      <ellipse cx="24" cy="15" rx="3" ry="9" fill={LEAF} />
      <ellipse cx="17.5" cy="19" rx="3" ry="8" fill={LEAF2} transform="rotate(-24 17.5 19)" />
      <ellipse cx="30.5" cy="19" rx="3" ry="8" fill={LEAF2} transform="rotate(24 30.5 19)" />
      <rect x="19.8" y="23" width="8.4" height="21" rx="4.2" fill="#C8D96B" />
      <path d="M23 28v12" stroke="#B4C95A" strokeWidth="1.4" strokeLinecap="round" opacity=".8" />
      <ellipse cx="26.6" cy="30" rx="2" ry="6" fill={SHINE} opacity=".3" />
    </>
  ),
};

/**
 * 画一个物品。找不到 key 时**不画**（返回 null），不画个占位圆 ——
 * 占位圆比没有更可疑：用户会以为「这个东西就是这样的」。
 */
export function ItemArt({ art, size = 46 }: { art: string; size?: number }) {
  const draw = ART[art];
  if (!draw) return null;
  return (
    <span className="iart" style={{ width: size, height: size }} aria-hidden="true">
      {/* viewBox 比图形实际范围（x 8–42 / y 3–45）略紧一点，等于把每张图放大约 14%：
          按 0 0 48 48 取景时，图形在圆底里显得又小又飘，像没画满。 */}
      <svg viewBox="3 3 42 42" width={size} height={size} focusable="false" aria-hidden="true">
        {draw()}
      </svg>
    </span>
  );
}
