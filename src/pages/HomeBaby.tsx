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
import { Sheet } from '../ui/components';

/**
 * 阶段概览卡内联插画：暖橙里的「橙瓣小兔」（沿用原型内联 SVG，不用 iframe）。
 * 装饰性、对读屏隐藏；主题变量只作用在外层背景，插画本身保持暖橙配色。
 */
export function RabbitArt() {
  const spark = 'M0 -9Q1 -1 7 0 Q1 1 0 9 Q-1 1 -7 0 Q-1 -1 0 -9Z';
  return (
    <svg className="hero__art" viewBox="0 0 240 205" fill="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="ndPeel" x1="0" y1="0" x2=".55" y2="1">
          <stop stopColor="#ffba42" />
          <stop offset="1" stopColor="#f1772d" />
        </linearGradient>
        <linearGradient id="ndMoon" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#fffdf7" />
          <stop offset="1" stopColor="#ffeacc" />
        </linearGradient>
      </defs>
      <circle fill="#fff4d3" cx="138" cy="99" r="86" opacity=".82" />
      <path
        fill="#fffdf6"
        opacity=".77"
        d="M1 105Q1 94 17 94Q25 74 43 90Q54 88 60 99Q64 106 56 106H3Z M165 60Q165 49 182 49Q187 28 206 38L211 45Q226 40 228 54Q237 52 238 60Z"
      />
      <g fill="#ef9f32">
        <path d={spark} transform="translate(63 51)" />
        <path d={spark} transform="translate(201 88)" />
        <circle cx="43" cy="73" r="2.8" />
        <circle cx="177" cy="29" r="2.1" />
      </g>
      <path d={spark} transform="translate(178 57)" fill="#fff" />
      <ellipse cx="130" cy="184" rx="80" ry="5.5" fill="#e3a05c" fillOpacity=".18" />
      <g transform="translate(8 -2) rotate(-9 120 128)">
        <path fill="#7e9d63" d="M174 161Q171 117 230 110Q220 151 174 161Z" />
        <path fill="#97b275" d="M177 161Q199 136 227 154Q210 179 177 161Z" />
        <path stroke="#527d54" strokeWidth="2.2" strokeLinecap="round" d="M162 169L212 123 M179 161L208 157" />
        <path fill="#73985f" d="M66 152Q16 155 4 119Q34 109 66 152Z" />
        <path fill="#9fb67f" d="M64 154Q32 137 13 161Q31 179 64 154Z" />
        <path stroke="#517c4b" strokeWidth="2.2" strokeLinecap="round" d="M69 160L23 128 M62 153L31 159" />
        <ellipse cx="120" cy="123" rx="87" ry="23" fill="#fb9640" />
        <ellipse cx="120" cy="123" rx="82" ry="20" fill="#fff2c8" />
        <ellipse cx="120" cy="124" rx="78" ry="17" fill="#ffb24a" />
        <path d="M58 113l10 16m-21-7 11 11m128-20-13 17m25-10-12 13" stroke="#fff5df" strokeWidth="2.5" />
        <g transform="rotate(17 113 88)">
          <path
            fill="url(#ndMoon)"
            stroke="#e4ac72"
            strokeWidth="1.6"
            d="M80 66C48 17 78 -4 96 60L104 57C93 3 132 2 121 60C156 61 168 93 156 117C146 138 85 145 67 124C49 103 55 78 80 66Z"
          />
          <ellipse transform="rotate(-19 82 46)" cx="82" cy="46" rx="5.4" ry="17.4" fill="#f7baa6" />
          <ellipse transform="rotate(4 112 43)" cx="112" cy="43" rx="5.5" ry="17.5" fill="#f7baa6" />
          <g stroke="#58392e" strokeLinecap="round" strokeWidth="2.6">
            <path d="M77 99q5 6 10 0M116 99q5 6 10 0m-25 6v3m-6 0q3 4 6 0q3 4 6 0" />
          </g>
          <path d="M98 103q3-2 6 0q-3 6-6 0" fill="#a7624a" />
          <ellipse cx="75" cy="109" rx="8" ry="4.6" fill="#ffb69e" />
          <ellipse cx="129" cy="109" rx="8" ry="4.6" fill="#ffb69e" />
          <path fill="#ffbb38" d="m134 66 4 6 7 1-5 5 1 7-7-4-7 4 1-7-5-5 7-1Z" />
        </g>
        <path
          d="M32 120Q116 161 207 120C201 164 173 187 119 187C74 187 38 168 32 120Z"
          fill="url(#ndPeel)"
        />
        <path d="M35 121Q118 160 204 121" stroke="#fff0bc" strokeWidth="5" strokeLinecap="round" />
        <path d="M55 145q8 13 21 17" stroke="#ffcc7b" strokeWidth="5" strokeLinecap="round" />
        <g fill="#fff3df" stroke="#edb17e" strokeWidth="1.4">
          <ellipse cx="83" cy="134" rx="13" ry="9" transform="rotate(17 83 134)" />
          <ellipse cx="141" cy="136" rx="13" ry="9" transform="rotate(-15 141 136)" />
        </g>
        <g fill="#d66b26">
          <circle cx="165" cy="160" r="1.8" />
          <circle cx="174" cy="153" r="2" />
          <circle cx="175" cy="161" r="1.6" />
          <circle cx="84" cy="168" r="2" />
        </g>
      </g>
    </svg>
  );
}

/** 孕期首屏：紧凑阶段概览卡（约 210px）+ 整行「宝宝这一周」展开入口。 */
export function PregnancyHero({
  weeks,
  dayInWeek,
  trimester,
  monthLabel,
  edd,
  remaining,
  progress,
  onOpenWeek,
}: {
  weeks: number;
  dayInWeek: number;
  trimester: number;
  monthLabel: string;
  edd: string;
  remaining: number;
  progress: number;
  onOpenWeek: () => void;
}) {
  const cur = babyAt(weeks);
  const b = cur.data;
  const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));

  return (
    <div className="babynow" data-babynow="1">
      <section className="hero hero--preg" aria-label="阶段概览">
        <RabbitArt />
        <div className="hero__copy">
          <span className="hero__label">
            <i className="hero__dot" />
            孕期 · 第 {trimester} 阶段{cur.overdue ? ' · 已过预产期' : ''}
          </span>
          <div className="hero__big">
            <strong>{weeks}</strong>
            <span className="hero__big-u">周</span>
            <span className="hero__big-s">
              {dayInWeek} 天 · {monthLabel}
            </span>
          </div>
          <div className="hero__sub">
            预产期 <strong>{fmtDot(edd)}</strong> · {remaining >= 0 ? '还有 ' + remaining + ' 天' : '已过 ' + -remaining + ' 天'}
          </div>
          <div className="progress" data-preg-progress={pct} aria-label={'孕期进度 ' + pct + '%'}>
            <span className="track">
              <i style={{ width: pct + '%' }} />
            </span>
            <span className="progress__val">{pct}%</span>
          </div>
        </div>
        <button className="hero__more" type="button" data-baby-all="1" data-baby-week="1" onClick={onOpenWeek}>
          <span className="hero__more-k">
            宝宝这一周
            <span className="babynow__week">孕 {b.week} 周</span>
          </span>
          <span className="hero__more-facts">
            ≈ {b.item} · {fmtLen(b.lenCm)} · {fmtWeight(b.weightG)}
          </span>
          <Icon name="chevron" size={16} />
        </button>
        <span className="weeknote">身长、体重仅供参考，偏大偏小以 B 超估重为准。</span>
      </section>
    </div>
  );
}

/** 桌面右栏「宝宝这一周」摘要卡；点击同样打开完整面板。 */
export function BabyWeekBox({ weeks, onOpen }: { weeks: number; onOpen: () => void }) {
  const b = babyAt(weeks).data;
  return (
    <section className="box home-week" data-home-week="1">
      <div className="home-box__head">
        <h2>宝宝这一周</h2>
        <button className="box-link" type="button" onClick={onOpen}>
          全孕周
          <Icon name="chevron" size={14} />
        </button>
      </div>
      <button className="week-fruit" type="button" onClick={onOpen}>
        <ItemArt art={b.art} size={40} />
        <span className="week-fruit__copy">
          <b>相当于{b.item}那么大</b>
          <small>
            {fmtLen(b.lenCm)} · {fmtWeight(b.weightG)}
          </small>
        </span>
      </button>
      <p>{b.change}</p>
      <div className="footnote">参考值 ±15% 内属正常，偏大偏小以 B 超估重为准。</div>
    </section>
  );
}

/**
 * 展开后的完整「宝宝这一周」：沿用原卡片全部内容与口径
 * （物品类比、身长体重、比例条、本周变化、这周注意、20→21 周换量法说明、
 *  前后周、4–40 周共 37 行对照表），不新增医学结论。
 */
export function BabyWeekSheet({
  open,
  onClose,
  weeks,
  dayInWeek,
  today,
}: {
  open: boolean;
  onClose: () => void;
  weeks: number;
  dayInWeek: number;
  today: string;
}) {
  const cur = babyAt(weeks);
  const b = cur.data;
  const around = babyAround(weeks);
  const p = scalePair(b.lenCm, b.objCm);
  const prev = around.prev;
  const sameRule = Boolean(prev && (prev.week <= LEN_SWITCH_WEEK) === (b.week <= LEN_SWITCH_WEEK));
  const dLen = prev && sameRule ? Math.round((b.lenCm - prev.lenCm) * 10) / 10 : null;
  const dW = prev ? b.weightG - prev.weightG : null;

  return (
    <Sheet open={open} title="宝宝这一周" onClose={onClose} tall>
      <div className="stack week-sheet">
        <div className="babynow__head">
          <span className="babynow__eyebrow">宝宝这一周{cur.overdue ? ' · 已过预产期' : ''}</span>
          <span className="babynow__head-r">
            <span className="babynow__week">
              孕 {b.week} 周{dayInWeek > 0 ? ' ' + dayInWeek + ' 天' : ''}
            </span>
          </span>
        </div>

        <div className="babynow__hero">
          <ItemArt art={b.art} size={52} />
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
        </div>

        <div className="small muted babynow__note">
          身长体重是同一孕周的中位参考值，个体差异可以有 ±15%；偏大偏小以 B 超估重为准，不用这组数字判断。
        </div>

        <div className="home-box__head week-sheet__head">
          <h3>全孕周对照</h3>
          <small className="muted">第 4–40 周</small>
        </div>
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
  );
}
