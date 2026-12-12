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
import { Icon } from '../ui/icons';
import { ItemArt } from '../ui/itemart';
import { Sheet } from '../ui/components';

/**
 * 首页的「宝宝这一周」。
 *
 * 首页原来在孕期只有一张大卡（孕周 + 进度环）和三格数字，中间是空的 ——
 * 每周真正想看的那个信息，其实是「他现在多大、长成什么样了」。
 *
 * 三条设计决定：
 *
 * 1. **物品类比放在标题位**，不是塞进正文。像「相当于一根胡萝卜」这种话，
 *    一眼看完就走人，藏在第三行没人会读。
 * 2. **两条比例条并排画**（宝宝 vs 物品）。只写「26cm」没有体感，
 *    两条尺子摆在一起，长度对比是眼睛直接看出来的，不需要换算。
 * 3. **「本周变化」与「这周注意」分两块，用不同底色**。前者是科普，后者是要做的事，
 *    混成一段就会被当成广告文案跳过去。
 *
 * 21 周换量法这件事在界面上必须显式说明（见 lenLabel 的副标与下面那条提示），
 * 否则用户会以为数据错了 —— 表里 20 周 16.4cm、21 周 26.7cm，差的不是一周的生长量。
 */
export function BabyNow({
  weeks,
  dayInWeek,
  today,
}: {
  /** 当前孕周（整数） */
  weeks: number;
  /** 本周第几天，0 表示刚满周 */
  dayInWeek: number;
  today: string;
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
    <div className="section babynow" data-babynow="1">
      <div className="babynow__card">
        <div className="babynow__head">
          <span className="babynow__eyebrow">宝宝这一周{cur.overdue ? ' · 已过预产期' : ''}</span>
          <span className="babynow__week">
            孕 {b.week} 周
            {dayInWeek > 0 ? ' ' + dayInWeek + ' 天' : ''}
          </span>
        </div>
        {/* 物品类比独占一行、给足宽度：390 屏上这一行如果和右边的孕周胶囊挤在一起，
            「大」字会掉到第二行单独站着，读起来像断句。
            左边那幅插图是同一件事的另一半 ——「一根白萝卜」这六个字对没买过菜的人
            不构成任何画面，一张小图就把「多大」说完了。 */}
        <div className="babynow__hero">
          <ItemArt art={b.art} size={58} />
          <div className="babynow__title">
            相当于<span className="babynow__item">{b.item}</span>那么大
          </div>
        </div>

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
          <button className="baround__more" type="button" onClick={() => setAll(true)} data-baby-all="1">
            全孕周
            <Icon name="chevron" size={13} />
          </button>
        </div>
      </div>

      <div className="small muted babynow__note">
        身长体重是同一孕周的中位参考值，个体差异可以有 ±15%；偏大偏小以 B 超估重为准，不用这组数字判断。
      </div>

      <Sheet open={all} title="孕周全对照" onClose={() => setAll(false)} tall>
        <div className="stack">
          <div className="small muted">
            头臀长从头顶量到屁股，头到脚量到脚趾 —— 从第 {LEN_SWITCH_WEEK + 1} 周起换了量法，所以 20 周和 21 周那两行会跳一下。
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
