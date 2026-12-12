import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../data/store';
import { Disclaimer, SectionHead, TopBar } from '../ui/components';
import { Icon } from '../ui/icons';
import { fmtCN, isYMD } from '../lib/date';
import { gestationOf } from '../lib/derive';
import { bazi, zodiacOf, GAN, GAN_WX, CANG_GAN, ZHI_WX, type BaziInput, type Wx } from '../lib/name/bazi';
import { resolveBasis, type Basis } from '../lib/name/basis';
import { charsFor, genderTag, needOf, neutralChars, suggestNames, type Gender } from '../lib/name/naming';

const KEY = 'nd_name_input';

interface FormState {
  ymd: string;
  hhmm: string;
  trueSolar: boolean;
  lng: string;
  lateZi: boolean;
  surname: string;
  /** 用字倾向：只影响候选字，不参与八字推算 */
  gender: Gender;
  /** 排盘依据：出生记录 / 预产期预演 / 手动填写。只影响提示文案，不改算法 */
  basis: Basis;
}

function loadForm(fallback: { ymd: string; hhmm: string }, hasBirth: boolean): FormState {
  let saved: unknown = null;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) saved = JSON.parse(raw);
  } catch (e) {
    /* 读不到 / 坏了都当没有存档 */
  }
  const picked = resolveBasis(saved as Parameters<typeof resolveBasis>[0], fallback, hasBirth);
  const o = saved && typeof saved === 'object' ? (saved as Partial<FormState>) : {};
  return {
    ymd: picked.ymd,
    hhmm: picked.hhmm,
    trueSolar: Boolean(o.trueSolar),
    lng: typeof o.lng === 'string' ? o.lng : '116.4',
    lateZi: o.lateZi !== false,
    surname: typeof o.surname === 'string' ? o.surname : '',
    gender: o.gender === 'boy' || o.gender === 'girl' ? o.gender : 'any',
    basis: picked.basis,
  };
}

function saveForm(f: FormState): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(f));
  } catch (e) {
    /* 忽略 */
  }
}

const WX_CLASS: Record<Wx, string> = { 木: 'mu', 火: 'huo', 土: 'tu', 金: 'jin', 水: 'shui' };

export function NamePage() {
  const s = useApp();
  /* 有真实出生时间就用它；没有就用档案里的预产期（末次月经 / 直接填 / B 超都已归一），
     时刻固定中午 12:00 —— 这一栏是假设值，页面会明确标成「预演」，不冒充真实四柱。 */
  const birth = s.profile.birth && s.profile.birth.at ? s.profile.birth.at : '';
  const edd = gestationOf(s.profile, s.today).edd;
  const fallback = {
    ymd: birth ? birth.slice(0, 10) : edd,
    hhmm: birth && birth.length >= 16 ? birth.slice(11, 16) : '12:00',
  };
  const [f, setF] = useState<FormState>(function () {
    return loadForm(fallback, Boolean(birth));
  });
  useEffect(
    function () {
      saveForm(f);
    },
    [f]
  );

  const lngNum = Number(f.lng);
  const input: BaziInput = {
    ymd: isYMD(f.ymd) ? f.ymd : fallback.ymd,
    hhmm: /^\d{2}:\d{2}$/.test(f.hhmm) ? f.hhmm : '12:00',
    lng: Number.isFinite(lngNum) ? lngNum : 116.4,
    trueSolar: f.trueSolar,
    lateZiNextDay: f.lateZi,
  };

  const r = useMemo(
    function () {
      return bazi(input);
    },
    [input.ymd, input.hhmm, input.lng, input.trueSolar, input.lateZiNextDay]
  );
  const need = useMemo(
    function () {
      return needOf(r);
    },
    [r]
  );
  const names = useMemo(
    function () {
      return suggestNames(f.surname.trim() || '姓', need, 6, f.gender);
    },
    [f.surname, need, f.gender]
  );

  /** 「男孩向 / 女孩向」，不限时为空串 */
  const gTag = genderTag(f.gender);

  const wxMax = Math.max.apply(
    null,
    (['木', '火', '土', '金', '水'] as Wx[]).map(function (w) {
      return r.wuxing[w];
    })
  );

  function set<K extends keyof FormState>(k: K, v: FormState[K]) {
    setF(function (old) {
      const next: FormState = { ...old };
      next[k] = v;
      return next;
    });
  }

  return (
    <div className="page page--name">
      <TopBar eyebrow="取名参考 · 民俗" title="八字排盘" />

      {f.basis === 'edd' && !birth ? (
        <div className="note note--warn" data-name-demo>
          <Icon name="alert" />
          <span>
            <b>按预产期预演，不是真实四柱。</b>
            宝宝还没出生，这里用档案里的预产期 {edd} 排盘，时刻假设为 12:00 —— 日柱、时柱都与真实出生时间无关，
            只用来提前看看取字方向。出生后在「新生儿」登记真实时间，这里会自动切回；也可以直接在下面改成实际时间。
          </span>
        </div>
      ) : null}

      <div className="note note--mild">
        <Icon name="info" />
        <span>
          这里只做排盘与用字参考：四柱按公开通行规则推算，节气时刻由天文算法算出。命理判断见仁见智，{''}
          <strong>本站不预测命运、不判吉凶</strong>，也不给名字打分。
        </span>
      </div>

      {/* 输入 */}
      <div className="section">
        <SectionHead
          title="出生信息"
          sub={
            f.basis === 'edd' && !birth
              ? '当前是预产期假设值；出生后改成实际时间即可'
              : '按出生地的钟表时间填写，越准越稳'
          }
        />
        <div className="card">
          <div className="nm-form">
            <label className="field">
              <span className="field__label">出生日期</span>
              <input
                className="input"
                type="date"
                value={f.ymd}
                onChange={function (e) {
                  setF(function (old) {
                    return { ...old, ymd: e.target.value, basis: 'manual' };
                  });
                }}
              />
            </label>
            <label className="field">
              <span className="field__label">出生时间</span>
              <input
                className="input"
                type="time"
                value={f.hhmm}
                onChange={function (e) {
                  setF(function (old) {
                    return { ...old, hhmm: e.target.value, basis: 'manual' };
                  });
                }}
              />
            </label>
          </div>

          <div className="field">
            <span className="field__label">宝宝性别（只影响候选用字，不改八字）</span>
            <div className="nm-switches">
              {(
                [
                  ['boy', '男孩'],
                  ['girl', '女孩'],
                  ['any', '不限'],
                ] as [Gender, string][]
              ).map(function (it) {
                return (
                  <button
                    key={it[0]}
                    type="button"
                    data-gender={it[0]}
                    className={'chip' + (f.gender === it[0] ? ' chip--on' : '')}
                    onClick={function () {
                      set('gender', it[0]);
                    }}
                  >
                    {it[1]}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="field">
            <span className="field__label">姓氏（用于候选名字，可留空）</span>
            <input
              className="input"
              type="text"
              inputMode="text"
              maxLength={2}
              placeholder="如：张"
              value={f.surname}
              onChange={function (e) {
                set('surname', e.target.value);
              }}
            />
          </label>

          <div className="nm-switches">
            <button
              type="button"
              className={'chip' + (f.trueSolar ? ' chip--on' : '')}
              onClick={function () {
                set('trueSolar', !f.trueSolar);
              }}
            >
              {f.trueSolar ? '已按真太阳时' : '用钟表时间'}
            </button>
            <button
              type="button"
              className={'chip' + (f.lateZi ? ' chip--on' : '')}
              onClick={function () {
                set('lateZi', !f.lateZi);
              }}
            >
              {f.lateZi ? '晚子时算次日' : '晚子时算当日'}
            </button>
          </div>

          {f.trueSolar ? (
            <label className="field">
              <span className="field__label">出生地经度（东经为正，如北京 116.4、上海 121.5、成都 104.1）</span>
              <input
                className="input"
                type="number"
                step="0.1"
                min="70"
                max="140"
                value={f.lng}
                onChange={function (e) {
                  set('lng', e.target.value);
                }}
              />
            </label>
          ) : null}

          <div className="nm-meta">
            <span>{fmtCN(input.ymd)}</span>
            <span>排盘用的时刻 {r.usedHhmm}</span>
            {r.shiftMin !== 0 ? <span>已偏移 {r.shiftMin} 分钟</span> : null}
          </div>
          {f.basis !== 'edd' && !birth ? (
            <button
              type="button"
              className="btn btn--ghost btn--block nm-back-edd"
              onClick={function () {
                setF(function (old) {
                  return { ...old, ymd: edd, hhmm: '12:00', basis: 'edd' };
                });
              }}
            >
              回到预产期预演（{fmtCN(edd)} 12:00）
            </button>
          ) : null}
        </div>
      </div>

      {/* 四柱 */}
      <div className="section">
        <SectionHead title="四柱" sub={'年柱按立春分界，月柱按节分界 · ' + zodiacOf(r.pillars.year)} />
        <div className="card">
          <div className="nm-grid4">
            {[
              { k: '年柱', p: r.pillars.year },
              { k: '月柱', p: r.pillars.month },
              { k: '日柱', p: r.pillars.day },
              { k: '时柱', p: r.pillars.hour },
            ].map(function (col) {
              const gw = GAN_WX[GAN.indexOf(col.p.gan)];
              const zw = ZHI_WX['子丑寅卯辰巳午未申酉戌亥'.indexOf(col.p.zhi)];
              return (
                <div className="nm-pillar" key={col.k}>
                  <div className="nm-pillar__k">{col.k}</div>
                  <div className={'nm-pillar__g wx-' + WX_CLASS[gw]}>{col.p.gan}</div>
                  <div className={'nm-pillar__z wx-' + WX_CLASS[zw]}>{col.p.zhi}</div>
                  <div className="nm-pillar__cang">
                    {CANG_GAN[col.p.zhi]
                      .map(function (c) {
                        return c.gan;
                      })
                      .join('')}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="nm-boundary">
            {r.jie ? (
              <span>
                出生在「{r.jie.name}」之后 · {r.jie.ymd} {r.jie.hhmm}
              </span>
            ) : (
              <span>未能定位节气边界</span>
            )}
            {r.yearBeforeLichun && r.lichun ? (
              <span>
                早于立春 {r.lichun.ymd} {r.lichun.hhmm}，年柱按上一年
              </span>
            ) : null}
          </div>

          {r.nearestBoundary ? (
            <div className="note note--warn">
              <Icon name="alert" />
              <span>
                出生时刻距「{r.nearestBoundary.name}」仅 {Math.abs(r.nearestBoundary.diffMin)} 分钟
                {r.nearestBoundary.diffMin >= 0 ? '（之后）' : '（之前）'}，交界处换柱。请核对出生时间的准确性；
                若正好卡在交界，可请专业排盘复核。
              </span>
            </div>
          ) : null}

          {r.notes.length ? (
            <div className="nm-notes">
              {r.notes.map(function (n, i) {
                return <div key={i}>{n}</div>;
              })}
            </div>
          ) : null}
        </div>
      </div>

      {/* 五行 */}
      <div className="section">
        <SectionHead title="五行分布" sub="天干计 1，地支按藏干比例折算，合计 8" />
        <div className="card">
          {(['木', '火', '土', '金', '水'] as Wx[]).map(function (w) {
            const v = r.wuxing[w];
            return (
              <div className="nm-wx-row" key={w}>
                <span className={'nm-wx-dot wx-' + WX_CLASS[w]}>{w}</span>
                <span className="nm-wx-bar">
                  <span
                    className={'nm-wx-fill wx-' + WX_CLASS[w]}
                    style={{ width: Math.round((v / (wxMax || 1)) * 100) + '%' }}
                  />
                </span>
                <span className="nm-wx-val">{v.toFixed(1).replace('.0', '')}</span>
              </div>
            );
          })}
          <div className="nm-meta">
            <span>日主 {r.dayMaster.gan}（{r.dayMaster.wx}）</span>
            <span>
              旺衰 <strong>{r.strength.label}</strong>（帮 {r.strength.support} / 耗 {r.strength.drain}）
            </span>
          </div>
          <div className="nm-notes">
            旺衰按「同我 + 生我为帮，其余为耗」加权粗算，月令额外加权。各派对旺衰判法不同，
            这里只作选字方向的参考，不作结论。
          </div>
        </div>
      </div>

      {/* 取名方向 */}
      <div className="section">
        <SectionHead
          title="取名方向"
          sub={gTag ? '先定补什么五行，再挑字；字库已按' + gTag + '收窄' : '先定补什么五行，再挑字'}
        />
        <div className="card">
          <div className="nm-need">
            {need.wx.map(function (w) {
              return (
                <span className={'nm-need-chip wx-' + WX_CLASS[w]} key={w}>
                  {w}
                </span>
              );
            })}
            <span className="nm-need-text">{need.reason}</span>
          </div>
          {need.avoid.length ? (
            <div className="nm-notes">按这个思路，取名时可少用 {need.avoid.join('、')} 字。</div>
          ) : null}

          <div className="nm-chars">
            {need.wx.map(function (w) {
              return (
                <div className="nm-char-group" key={w}>
                  <div className="nm-char-head">
                    <span className={'nm-wx-dot wx-' + WX_CLASS[w]}>{w}</span>
                    <span>
                      属{w}的常用字{gTag ? ' · ' + gTag : ''}
                    </span>
                  </div>
                  <div className="nm-char-list">
                    {charsFor(w, f.gender).map(function (c) {
                      return (
                        <span className="nm-char" key={c.c} title={c.mean}>
                          <b>{c.c}</b>
                          <em>
                            {c.py} {c.tone}
                          </em>
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            <div className="nm-char-group">
              <div className="nm-char-head">
                <span className="nm-wx-dot">中性</span>
                <span>五行不显、只求顺口的字{gTag ? ' · ' + gTag : ''}</span>
              </div>
              <div className="nm-char-list">
                {neutralChars(f.gender).map(function (c) {
                  return (
                    <span className="nm-char" key={c.c} title={c.mean}>
                      <b>{c.c}</b>
                      <em>
                        {c.py} {c.tone}
                      </em>
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
          {gTag ? (
            <div className="nm-notes">
              上面只列{gTag}的字（已藏起偏另一侧的字）；点「不限」可看全部。
            </div>
          ) : null}
        </div>
      </div>

      {/* 候选名字 */}
      <div className="section">
        <SectionHead
          title="可念的组合"
          sub={
            f.gender === 'boy'
              ? '按男孩用字倾向筛选，只检查五行、字义与声调，不打分'
              : f.gender === 'girl'
                ? '按女孩用字倾向筛选，只检查五行、字义与声调，不打分'
                : '男女用字都收，只检查五行、字义与声调，不打分'
          }
        />
        <div className="card">
          {f.basis === 'edd' && !birth ? (
            <div className="note note--warn">
              <Icon name="alert" />
              <span>这一组是按预产期预演的方向，日柱与时柱都不是真实值；出生后请改回真实时间再看。</span>
            </div>
          ) : null}
          {f.surname.trim() ? null : (
            <div className="note">
              <Icon name="info" />
              <span>上面填上姓氏，这里就给出带姓的组合。</span>
            </div>
          )}
          <div className="nm-names">
            {names.map(function (n) {
              return (
                <div className="nm-name" key={n.full}>
                  <div className="nm-name__full">{n.full}</div>
                  <div className="nm-name__py">{n.pinyin}</div>
                  <div className="nm-name__tone">{n.toneNote}</div>
                  <div className="nm-name__mean">
                    {n.chars[0].mean}；{n.chars[1].mean}。
                  </div>
                </div>
              );
            })}
          </div>
          <div className="nm-notes">
            性别只决定「从哪些字里挑」：男孩向去掉偏柔的字、女孩向去掉偏刚的字，中性字两边都留；
            它不改四柱，也不改补五行的结论。
            这些组合只解决「五行对上、念着顺」；笔画五格、方言谐音、家族辈分、重名率都没算。
            定名之前建议把名字念给家人听一遍，并查一下当地方言读音。
          </div>
        </div>
      </div>

      {/* 说明 */}
      <div className="section">
        <SectionHead title="口径与局限" sub="这一页凭什么这么算" />
        <div className="card">
          <div className="nm-notes nm-notes--block">
            <div>
              <strong>节气</strong>：太阳视黄经到 15° 整数倍的瞬间，用截断 VSOP87 + 章动 + 光行差计算，
              按东经 120° 时间输出。已对香港天文台公布的 2026 年 24 个节气逐条核对，最大差 1 分钟。
            </div>
            <div>
              <strong>日柱</strong>：儒略日数推六十甲子，锚点用 2000 年 1 月 1 日 = 戊午日（已与三家万年历核对）。
            </div>
            <div>
              <strong>年柱 / 月柱</strong>：年以立春换、月以十二节换，月干用五虎遁、时干用五鼠遁。
              不是按农历初一换年、也不是按农历月换月。
            </div>
            <div>
              <strong>两处流派差异不替你选</strong>：晚子时（23:00 后算不算次日）与真太阳时（要不要按经度换算），
              上面都做成了开关，两种口径的结果可以自己对照。
            </div>
            <div>
              <strong>预产期预演</strong>：没登记出生时间时，日期取档案里的预产期、时刻假设为 12:00。
              预产期前后两周出生都属正常，那几天的日柱、时柱完全不同，所以这一栏只是提前看取字方向，
              <strong>不能当作真实八字</strong>；登记真实出生时间后会自动切回。
            </div>
            <div>
              <strong>不做的部分</strong>：不算五格笔画（康熙笔画需要逐字查字书，本站没有可核验的数据），
              不做吉凶评分，不预测性格与运势，不推荐改名时机。
            </div>
          </div>
          <div className="nm-notes">
            本节内容属民俗文化整理，不构成任何医疗、教育或人生建议；孩子的健康与发育问题请咨询儿科医生。
          </div>
          <Disclaimer />
        </div>
      </div>
    </div>
  );
}
