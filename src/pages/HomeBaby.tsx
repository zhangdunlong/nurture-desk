import { useState } from 'react';
import {
  BABY_WEEKS,
  LEN_SWITCH_WEEK,
  babyAround,
  babyAt,
  fmtJin,
  fmtLen,
  fmtWeight,
  lenLabel,
  scalePair,
} from '../lib/babydev';
import { fmtDot } from '../lib/date';
import { Icon } from '../ui/icons';
import { ItemArt } from '../ui/itemart';
import { Ring, Sheet } from '../ui/components';

/**
 * 孕期首页首屏（2026-12-17 合并重设计）。
 *
 * 原来是两张整宽卡上下堆叠：「孕期大卡（孕周 + 进度环 + CTA）」和「宝宝这一周」。
 * 在 390 屏上它们占了 216 + 560 = 776px，首屏只来得及看半张宝宝卡，
 * 三格数字被挤到 895px 以下；桌面上两张卡各自拉满 960px，比例条被拉成一条长横幅。
 * 现在合成一张卡、上下两个区域（桌面左右两栏）：
 *
 *   今天（左/上）  孕周、阶段、预产期、倒计时、进度环、记录 CTA
 *   这一周（右/下）物品类比、身长体重、比例条、本周变化、这周注意、前后周、全孕周
 *
 * 两条设计决定继续保留：
 *
 * 1. **物品类比放在标题位**，不是塞进正文。像「相当于一根胡萝卜」这种话，
 *    一眼看完就走人，藏在第三行没人会读。
 * 2. **「本周变化」与「这周注意」分两块，用不同底色**。前者是科普，后者是要做的事，
 *    混成一段就会被当成广告文案跳过去。
 *
 * 21 周换量法这件事在界面上必须显式说明（见 lenLabel 的副标与下面那条提示），
 * 否则用户会以为数据错了 —— 表里 20 周 16.4cm、21 周 26.7cm，差的不是一周的生长量。
 *
 * 2026-12-18 移动端紧凑重排：手机上一屏全是这张卡（660px），下面的三格、「下一步」
 * 和入口网格都被顶到第二屏。现改为按「今天 / 这一周」两段压进约 430px：
 *   今天  进度环缩到 64px、行距收紧、主行动按钮变矮（34px）
 *   这一周 小标题与孕周胶囊合并成一行、插图 52、数值字号降一档、比例条去右侧重复数字、
 *         「本周变化 / 这周注意」标题移到正文左侧同一行、前后周胶囊缩小
 *   参考值完整说明移进「孕周全对照」弹层，卡下只留一行最短的提醒
 * 桌面端（≥900px）仍是原来的一卡两区 / 两栏排版。
 */
export function PregnancyHero({
  weeks,
  dayInWeek,
  today,
  trimester,
  monthLabel,
  edd,
  remaining,
  progress,
  go,
}: {
  /** 当前孕周（整数） */
  weeks: number;
  /** 本周第几天，0 表示刚满周 */
  dayInWeek: number;
  today: string;
  /** 1 / 2 / 3 */
  trimester: number;
  /** 孕月胶囊文案，如「第 8 个月」 */
  monthLabel: string;
  /** 预产期 YYYY-MM-DD */
  edd: string;
  /** 距预产期天数，负数表示已过 */
  remaining: number;
  /** 0–1 */
  progress: number;
  go: (path: string) => void;
}) {
  const [all, setAll] = useState(false);
  const cur = babyAt(weeks);
  const b = cur.data;
  const around = babyAround(weeks);
  const p = scalePair(b.lenCm, b.objCm);

  /* 上周的身长用来算「这周长了多少」（体重同理）。跨过 20→21 周那条界线时口径变了，
     这个差值就没有意义 —— 所以只在同一量法内给差值，换尺子那周直接不给。
     用 <= 判断：20 周这一格仍是头臀长，21 周才换成头到脚。 */
  const prev = around.prev;
  const sameRule = prev && (prev.week <= LEN_SWITCH_WEEK) === (b.week <= LEN_SWITCH_WEEK);
  const dLen = prev && sameRule ? Math.round((b.lenCm - prev.lenCm) * 10) / 10 : null;
  const dW = prev ? b.weightG - prev.weightG : null;

  return (
    <div className="babynow" data-babynow="1">
      <div className="hero hero--preg">
        {/* 今天：孕周 + 进度环 + 主行动 */}
        <div className="preg__today">
          <div className="hero__row">
            <div className="preg__id">
              <span className="hero__label">孕期 · 第 {trimester} 阶段</span>
              <div className="hero__week">
                <span className="hero__num">{weeks}</span>
                <span className="hero__unit">周</span>
                <span className="hero__day">{dayInWeek} 天</span>
                <span className="hero__month">{monthLabel}</span>
              </div>
              <div className="hero__meta">
                预产期 <strong>{fmtDot(edd)}</strong>
                <span className="hero__meta-sep">·</span>
                {/* 原来这里写「已孕 181 天」，与左边「25 周 6 天」是同一件事的两种单位；
                    对孕晚期的人来说「还有多少天」才是每天要看的那一个数。 */}
                <span className="hero__meta-item">
                  {remaining >= 0 ? '还有 ' + remaining + ' 天' : '已过预产期 ' + -remaining + ' 天'}
                </span>
              </div>
            </div>
            <div className="preg__ring">
              <Ring progress={progress} value={Math.round(progress * 100) + '%'} cap="孕期进度" />
            </div>
          </div>
          <button className="hero__cta" type="button" onClick={() => go('/log')}>
            记录今天的身体信号
            <Icon name="chevron" size={16} />
          </button>
        </div>

        {/* 这一周：宝宝现在多大、这周在发生什么 */}
        <div className="preg__week">
          <div className="babynow__head">
            <span className="babynow__eyebrow">宝宝这一周{cur.overdue ? ' · 已过预产期' : ''}</span>
            <span className="babynow__head-r">
              <span className="babynow__week">
                孕 {b.week} 周
                {dayInWeek > 0 ? ' ' + dayInWeek + ' 天' : ''}
              </span>
              {/* 「全孕周」跟孕周胶囊放在一起：它看的是所有孕周，而不是某一周的前后对照 */}
              <button className="baround__more" type="button" onClick={() => setAll(true)} data-baby-all="1">
                全孕周
                <Icon name="chevron" size={13} />
              </button>
            </span>
          </div>

          {/* 物品类比独占一行、给足宽度：左边那幅插图是同一件事的另一半 ——
              「一根白萝卜」这六个字对没买过菜的人不构成任何画面，一张小图就把「多大」说完了。 */}
          <div className="babynow__hero">
            <ItemArt art={b.art} size={52} />
            <div className="babynow__title">
              相当于<span className="babynow__item">{b.item}</span>那么大
            </div>
          </div>

          {/* 身长/体重 与 两条比例条：桌面上并排成两栏，窄屏下上下排 */}
          <div className="preg__metrics">
            <div className="babynow__stats">
              <div className="bstat">
                <span className="bstat__k">身长</span>
                <span className="bstat__v" data-baby-len="1">
                  {fmtLen(b.lenCm)}
                </span>
                <span className="bstat__u">
                  {lenLabel(b.week)}
                  {dLen !== null ? ' · 比上周 +' + dLen + ' cm' : ''}
                </span>
              </div>
              <div className="bstat">
                <span className="bstat__k">体重</span>
                <span className="bstat__v" data-baby-weight="1">
                  {fmtWeight(b.weightG)}
                </span>
                <span className="bstat__u">
                  {fmtJin(b.weightG)}
                  {dW !== null && dW > 0 ? ' · 比上周 +' + Math.round(dW) + ' g' : ''}
                </span>
              </div>
            </div>

            {/* 两条比例条：长度这种东西，文字说「26 厘米」不如并排比一次 */}
            <div className="bbars" aria-hidden="true">
              <div className="bbar">
                <span className="bbar__k">宝宝</span>
                <span className="bbar__track">
                  <span className="bbar__fill bbar__fill--baby" style={{ width: p.baby + '%' }} />
                </span>
                <span className="bbar__v">{fmtLen(b.lenCm)}</span>
              </div>
              <div className="bbar">
                <span className="bbar__k">{b.item}</span>
                <span className="bbar__track">
                  <span className="bbar__fill bbar__fill--obj" style={{ width: p.obj + '%' }} />
                </span>
                <span className="bbar__v">约 {fmtLen(b.objCm)}</span>
              </div>
            </div>
          </div>

          <div className="bblocks">
            <div className="bblk">
              <span className="bblk__k">
                <Icon name="activity" size={14} /> 本周变化
              </span>
              <p className="bblk__p">{b.change}</p>
            </div>
            <div className="bblk bblk--tip">
              <span className="bblk__k">
                <Icon name="alert" size={14} /> 这周注意
              </span>
              <p className="bblk__p">{b.tip}</p>
            </div>
          </div>

          {b.week === LEN_SWITCH_WEEK ? (
            <div className="babynow__switch">
              <Icon name="info" size={14} />
              <span>
                下周起，身长从「头臀长」改量「头到脚」，所以那时的数字会明显变大 —— 不是一周长了一大截，是换了把尺子。
              </span>
            </div>
          ) : null}

          <div className="babynow__around">
            <span className="baround__item">
              <span className="baround__k">上周</span>
              {around.prev ? around.prev.item : '—'}
            </span>
            <span className="baround__item baround__item--on">
              <span className="baround__k">现在</span>
              {b.item}
            </span>
            <span className="baround__item">
              <span className="baround__k">下周</span>
              {around.next ? around.next.item : '已足月'}
            </span>
          </div>
        </div>
      </div>

      <div className="small muted babynow__note">
        参考值 ±15% 内属正常，偏大偏小以 B 超估重为准。
      </div>

      <Sheet open={all} title="孕周全对照" onClose={() => setAll(false)} tall>
        <div className="stack">
          <div className="small muted">
            头臀长从头顶量到屁股，头到脚量到脚趾 —— 从第 {LEN_SWITCH_WEEK + 1} 周起换了量法，所以 20 周和 21 周那两行会跳一下。
          </div>
          {/* 卡下那行提醒为了首屏高度已缩成一句短话，完整口径（中位参考值 + ±15%）
              留在这里，点开对照表的人能看到全句。 */}
          <div className="small muted">
            身长体重是同一孕周的中位参考值，个体差异可以有 ±15%；偏大偏小以 B 超估重为准，不用这组数字判断。
          </div>
          <div className="card card--flush">
            {BABY_WEEKS.map(function (x) {
              const on = x.week === b.week;
              return (
                <div className={'brow' + (on ? ' brow--on' : '')} key={x.week} data-baby-row={x.week}>
                  <span className="brow__w">{x.week} 周</span>
                  <span className="brow__item">
                    {/* 表里每个物品配一张小图：滑这张表的时候，人是在找「我大概到哪儿了」，
                        「一个白萝卜」和一根画出来的萝卜，后者的定位速度快得多 */}
                    <ItemArt art={x.art} size={24} />
                    <span className="brow__name">{x.item}</span>
                  </span>
                  <span className="brow__num">{fmtLen(x.lenCm)}</span>
                  <span className="brow__num brow__num--w">{fmtWeight(x.weightG)}</span>
                </div>
              );
            })}
          </div>
          <div className="small muted">今天：{today} · 当前 孕 {b.week} 周</div>
        </div>
      </Sheet>
    </div>
  );
}
