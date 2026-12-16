import { useEffect, useMemo, useRef, useState } from 'react';
import { Disclaimer, SectionHead, STORY_TABS, SubTabs } from '../ui/components';
import { Icon } from '../ui/icons';
import { getToken } from '../data/auth';
import { markStoryTold, storyFavs, storyTold, toggleStoryFav, useApp } from '../data/store';
import {
  creditLine,
  fetchPicture,
  hasAudio,
  levelLabel,
  PICTURE_LEVELS,
  refreshPicture,
  type PicturePayload,
  type PictureStory,
} from '../data/picture';
import { charCount, readingMinutes } from '../lib/story/core';
import { pickDaily } from '../lib/story/daily';
import { toldToday } from '../lib/story/marks';
import { fmtCN } from '../lib/date';

/** 「换一组」点到第几次。只记当天：日期一对不上就当没点过。 */
const SKIP_KEY = 'nd_story_skip';

function readSkip(day: string): number {
  try {
    const raw = window.localStorage.getItem(SKIP_KEY);
    if (!raw) return 0;
    const d = JSON.parse(raw) as { d?: string; n?: number };
    if (!d || d.d !== day) return 0;
    const n = Number(d.n);
    return isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writeSkip(day: string, n: number): void {
  try {
    window.localStorage.setItem(SKIP_KEY, JSON.stringify({ d: day, n: n }));
  } catch {
    /* 隐私模式：这次会话里 state 顶着，第二天自然从日期重算 */
  }
}

/** 页数 × 页文本 → 分钟。沿用 core.ts 的 200 字/分钟，两处口径不能分家。 */
function minutesOf(st: PictureStory): number {
  return readingMinutes(
    st.pages.map(function (p) {
      return p.text;
    }),
  );
}

function PictureCard({ st, onOpen }: { st: PictureStory; onOpen: () => void }) {
  return (
    <button className="pic-card" type="button" onClick={onOpen}>
      <span className="pic-card__top">
        <span className="pic-card__title">{st.title}</span>
        <span className="pic-card__time">
          <Icon name="clock" size={13} />
          {minutesOf(st)} 分钟
        </span>
      </span>
      <span className="pic-card__peek">{st.pages[0] ? st.pages[0].text : ''}</span>
          <span className="pic-card__foot">
            <span className="pic-level">{levelLabel(st.level)}</span>
            {/* 译文绘本没有录音，写「有朗读」就是骗人；这条得按书自己说 */}
            <span className="pic-card__n">
              {st.pages.length} 页 · {hasAudio(st) ? '有朗读' : '家长念'}
            </span>
          </span>
    </button>
  );
}

/**
 * 有声绘本列表。
 *
 * 抓取跑在手机自己的 chroot 里（tools/story/fetch.py 由服务端定时调），
 * 所以这一页不需要 PC 参与；「重新抓一次」是给刚改完抓取规则时用的，
 * 平时不用点 —— 服务端每 12 小时自己跑一遍。
 */
export function PictureList({ go }: { go: (path: string) => void }) {
  const app = useApp();
  const [payload, setPayload] = useState<PicturePayload | null>(null);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [level, setLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  /* 今天（真实日期，不是预览日期）：轮换按它算，讲过的角标也按它判 */
  const today = app.realToday;
  const [skip, setSkip] = useState(0);
  useEffect(
    function () {
      setSkip(readSkip(today));
    },
    [today]
  );

  useEffect(function () {
    let alive = true;
    fetchPicture(getToken()).then(function (r) {
      if (!alive) return;
      setPayload(r.payload);
      setStale(r.stale);
      setError(r.error);
      setLoading(false);
    });
    return function () {
      alive = false;
    };
  }, []);

  const all = (payload && payload.stories) || [];
  /* 几本是我们自己译的。不读 stats：旧缓存里没有那个字段，而书上有 src */
  const translatedN = all.filter(function (x) {
    return x.src === 'asb';
  }).length;
  const list = level
    ? all.filter(function (x) {
        return x.level === level;
      })
    : all;
  /* 今晚这组：只由日期决定，不看「讲没讲过」—— 讲完一本就换掉推荐，
     用户会以为界面在乱跳。讲过的用角标提示，换不换由人点「换一组」。 */
  const told = storyTold();
  const daily = useMemo(
    function () {
      return pickDaily(all, today, skip, 3);
    },
    [all, today, skip]
  );
  const dailyAllTold =
    daily.length > 0 &&
    daily.filter(function (st) {
      return toldToday(told, st.id, today);
    }).length === daily.length;
  /* 只留真有篇目的级别：源站 1–5 级不是每批都齐，空 chip 点进去是白页 */
  const levels = PICTURE_LEVELS.filter(function (lv) {
    return (
      all.filter(function (x) {
        return x.level === lv[0];
      }).length > 0
    );
  });

  return (
    <div className="page page--story page--picture">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">抓来的中文绘本 · 每页带普通话朗读</div>
          <h1 className="topbar__title">有声绘本</h1>
        </div>
        <div className="topbar__actions">
          <button
            className="iconbtn"
            type="button"
            aria-label="重新抓取"
            disabled={busy}
            onClick={function () {
              setBusy(true);
              setMsg('');
              refreshPicture(getToken()).then(function (r) {
                setBusy(false);
                setMsg(r.ok ? r.message : '没抓成：' + r.message);
                if (r.payload) {
                  setPayload(r.payload);
                  setStale(false);
                  setError('');
                  setLoading(false);
                }
              });
            }}
          >
            <Icon name="download" size={19} />
          </button>
        </div>
      </div>

      <SubTabs items={STORY_TABS} label="故事" />

      {loading ? (
        <div className="empty">正在读取绘本库…</div>
      ) : all.length === 0 ? (
        <div className="empty">
          绘本库还是空的。服务端每 12 小时会自己抓一次；想马上要，点右上角的下载按钮。
          {msg ? <div className="pic-msg">{msg}</div> : null}
        </div>
      ) : (
        <>
          <div className="pic-head">
            <span className="pic-head__k">库内</span>
            <span className="pic-head__v">{all.length} 本</span>
            <span className="pic-head__k">来源</span>
            {/* 两个源：原版 40 本 + 我们译的若干本。只写「Storybooks Canada」
                会让那几本译文书看起来也是他们出的，署名就不对了 */}
            <span className="pic-head__v">
              {payload ? payload.source.name : ''}
              {translatedN ? '（+ ' + translatedN + ' 本译文）' : ''}
            </span>
            <span className="pic-head__k">抓取于</span>
            <span className="pic-head__v">
              {payload && payload.generatedAt ? fmtCN(payload.generatedAt.slice(0, 10), false) : '—'}
            </span>
          </div>

          {msg ? <div className="note note--mild">{msg}</div> : null}
          {stale ? (
            <div className="note">
              <Icon name="info" />
              <span>
                {error === 'unauthorized'
                  ? '登录已过期，这一页显示的是本机缓存。刷新或重新登录后会自动更新。'
                  : '这次没连上服务端，下面显示的是本机缓存的内容。'}
              </span>
            </div>
          ) : null}

          {/* 按日期轮换的那一组。放在筛选条上面：进这一页最常见的目的是
              「今晚讲哪个」，而不是「我要找某一本」。库是固定 40 本，
              不给一组现成的，就得每次从 40 张卡片里自己挑。 */}
          {daily.length ? (
            <div className="section pic-daily-sec">
              <SectionHead title="今晚讲这本" sub="按日期轮换 · 明天是另外几本" />
              <div className="st-list">
                {daily.map(function (st, i) {
                  const done = toldToday(told, st.id, today);
                  return (
                    <div className="pic-daily" key={st.id}>
                      {/* 角标放在卡片外面一行：卡片里右上角是「几分钟」、左下是级别、
                          右下是页数，压上去必然打架 */}
                      {i === 0 || done ? (
                        <div className="pic-daily__marks">
                          {i === 0 ? <span className="pic-daily__tag">今晚</span> : null}
                          {done ? <span className="pic-daily__told">今天讲过了</span> : null}
                        </div>
                      ) : null}
                      <PictureCard st={st} onOpen={() => go('/story/picture/' + st.sid)} />
                    </div>
                  );
                })}
              </div>
              <div className="pic-daily__foot">
                <button
                  className="chip"
                  type="button"
                  data-story-shuffle="1"
                  onClick={function () {
                    const n = skip + 1;
                    setSkip(n);
                    writeSkip(today, n);
                  }}
                >
                  <Icon name="book" size={14} /> 换一组
                </button>
                <span className="small muted">
                  {dailyAllTold ? '这一组今晚都讲过了，换一组吧' : '库里的 ' + all.length + ' 本每天轮着端上来'}
                </span>
              </div>
            </div>
          ) : null}

          <div className="chips chips--wrap st-tagbar">
            <button
              type="button"
              className={'chip chip--tag' + (level === 0 ? ' chip--on' : '')}
              onClick={function () {
                setLevel(0);
              }}
            >
              全部
            </button>
            {levels.map(function (lv) {
              return (
                <button
                  key={lv[0]}
                  type="button"
                  className={'chip chip--tag' + (level === lv[0] ? ' chip--on' : '')}
                  onClick={function () {
                    setLevel(lv[0]);
                  }}
                >
                  {lv[1]}
                </button>
              );
            })}
          </div>

          <div className="section">
            <SectionHead
              title={level ? levelLabel(level) : '全部绘本'}
              sub={
                list.length +
                ' 本 · 长的一本念 ' +
                (list.length
                  ? Math.max.apply(
                      null,
                      list.map(function (x) {
                        return minutesOf(x);
                      }),
                    )
                  : 0) +
                ' 分钟'
              }
            />
            <div className="st-list">
              {list.map(function (st) {
                return <PictureCard key={st.id} st={st} onOpen={() => go('/story/picture/' + st.sid)} />;
              })}
            </div>
          </div>

          <div className="note note--mild">
            <Icon name="info" />
            <span>
              这些绘本来自 {payload ? payload.source.name : ''}（{payload ? payload.source.license : ''}），
              文字与朗读都不是我们写的：{payload ? payload.source.note : ''}。
              每本详情页都标了作者、绘者、译者、朗读者，不要删掉再转发。
            </span>
          </div>
          <div className="note note--mild">
            <Icon name="info" />
            <span>
              中文开放绘本只有这么多：{all.length - translatedN} 本是原版，每页带真人普通话朗读；
              另外 {translatedN} 本是拿 African Storybook 的英文绘本译成简体中文的（CC BY 4.0，
              作者与插画师写在每本的署名里）。<b>这几本没有录音，要家长念。</b>
              抓取每天照跑，源站不新增就不会变多 —— 所以上面按日期轮换：每天端上来三本，讲过的会标出来。
            </span>
          </div>
        </>
      )}

      <Disclaimer />
    </div>
  );
}

/**
 * 绘本详情：一页一句，页与页之间不合并。
 *
 * 为什么不做成「整篇正文」：绘本的节奏就是翻页 —— 一页一句、看一眼图、
 * 听一遍，再翻。拼成一大段就把这个动作抹平了，孩子会跟丢。
 */
export function PictureDetail({ sid, go }: { sid: string; go: (path: string) => void }) {
  const s = useApp();
  const [payload, setPayload] = useState<PicturePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(function () {
    let alive = true;
    fetchPicture(getToken()).then(function (r) {
      if (!alive) return;
      setPayload(r.payload);
      setLoading(false);
    });
    return function () {
      alive = false;
    };
  }, []);

  /* 换页 / 离开页面时把上一段掐掉，否则翻到下一篇还在念上一篇 */
  useEffect(function () {
    return function () {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [sid]);

  const all = (payload && payload.stories) || [];
  const st = all.filter(function (x) {
    return x.sid === sid;
  })[0];

  function play(p: { n: number; audio: string }) {
    if (!p.audio) return;
    if (playing === p.n) {
      if (audioRef.current) audioRef.current.pause();
      setPlaying(0);
      return;
    }
    if (audioRef.current) audioRef.current.pause();
    const a = new Audio(p.audio);
    audioRef.current = a;
    a.onended = function () {
      setPlaying(0);
    };
    a.onerror = function () {
      setPlaying(0);
    };
    /* play() 返回的是 Promise，且会被下一次 pause() 打断成 AbortError。
       翻页、离开页面都会触发，不接住就是一条没人管的报错（浏览器控制台红字）。 */
    const started = a.play();
    if (started && started.catch) {
      started.catch(function () {
        /* 只有「被打断的还是当前这一段」才清播放态：
           翻到下一页时上一段的 catch 会晚一步到，那时不清会把新的一段也停掉 */
        if (audioRef.current === a) setPlaying(0);
      });
    }
    setPlaying(p.n);
  }

  if (loading) {
    return (
      <div className="page page--story page--picture">
        <div className="empty">正在读取…</div>
      </div>
    );
  }

  if (!st) {
    return (
      <div className="page page--story page--picture">
        <div className="topbar">
          <div>
            <div className="topbar__eyebrow">有声绘本</div>
            <h1 className="topbar__title">没找到这一本</h1>
          </div>
        </div>
        <div className="empty">编号对不上，或者绘本库还没同步到这台设备。</div>
        <button className="btn btn--block" type="button" onClick={() => go('/story/picture')}>
          回有声绘本
        </button>
        <Disclaimer />
      </div>
    );
  }

  const idx = all.map(function (x) {
    return x.sid;
  }).indexOf(st.sid);
  const prev = idx > 0 ? all[idx - 1] : null;
  const next = idx >= 0 && idx < all.length - 1 ? all[idx + 1] : null;

  const told = storyTold()[st.id];
  const fav = storyFavs().indexOf(st.id) >= 0;
  const toldNow = told ? told.last === s.today : false;

  return (
    <div className="page page--story page--picture page--picture-detail">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">
            {levelLabel(st.level)} · {st.pages.length} 页
          </div>
          <h1 className="topbar__title">{st.title}</h1>
        </div>
        <div className="topbar__actions">
          <button className="iconbtn" type="button" aria-label="回有声绘本" onClick={() => go('/story/picture')}>
            <Icon name="book" size={19} />
          </button>
        </div>
      </div>

      <div className="st-meta">
        <span className="st-meta__item">
          <Icon name="clock" size={14} /> 约 {minutesOf(st)} 分钟
        </span>
        {/* 字数按页文本现算，不直接用服务端给的 chars：
            那个数是抓取时算的，万一哪天清洗规则改了，两边就对不上了 */}
        <span className="st-meta__item">
          {charCount(
            st.pages.map(function (p) {
              return p.text;
            }),
          )}{' '}
          字
        </span>
        {/* 没有录音的书写「家长念」，不能写「0 段朗读」——
            家长会以为坏了，其实是这本来就没有录音 */}
        <span className="st-meta__item">
          <Icon name={hasAudio(st) ? 'bell' : 'book'} size={14} />
          {hasAudio(st) ? st.pages.length + ' 段朗读' : '没有录音，家长念'}
        </span>
        {told ? (
          <span className="st-meta__item">
            <Icon name="check" size={14} /> 讲过 {told.n} 次 · {fmtCN(told.last, false)}
          </span>
        ) : null}
      </div>

      <div className="pic-credit">
        <span className="pic-credit__cap">署名</span>
        <span className="pic-credit__text">{creditLine(st.credits)}</span>
        <a className="pic-credit__src" href={st.url} target="_blank" rel="noopener noreferrer">
          原页
          <Icon name="external" size={12} />
        </a>
      </div>

      {/* 译文绘本要自己交代清楚：为什么没有「听」、原文是谁的 */}
      {!hasAudio(st) ? (
        <div className="note note--mild">
          <Icon name="info" />
          <span>
            这本是从 African Storybook 的英文绘本译成简体中文的，暂没有录音 —— 正好你来念。
            原文与插画按 CC BY 4.0 使用，作者与插画师见上面的署名。
          </span>
        </div>
      ) : null}

      <div className="pic-pages">
        {st.pages.map(function (p, i) {
          const on = playing === p.n;
          return (
            <div className={'pic-page' + (on ? ' pic-page--on' : '')} key={st.id + '-' + p.n}>
              <div className="pic-page__no">{i + 1}</div>
              <p className="pic-page__text">{p.text}</p>
              {p.audio ? (
                <button
                  className={'pic-play' + (on ? ' pic-play--on' : '')}
                  type="button"
                  aria-label={on ? '暂停朗读' : '听这一页'}
                  onClick={function () {
                    play(p);
                  }}
                >
                  {/* 播放中把铃铛换成三根跳动的音条（纯装饰，读屏读 aria-label）：
                      一页念完才会回到「听」，不会出现动画停了声音还在放 */}
                  {on ? (
                    <span className="pic-play__bars" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : (
                    <Icon name="bell" size={15} />
                  )}
                  {on ? '停止' : '听'}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="st-acts">
        <button
          className={'st-act' + (toldNow ? ' st-act--done' : '')}
          type="button"
          onClick={() => markStoryTold(st.id)}
        >
          <Icon name="check" size={15} />
          {toldNow ? '再记一次' : '讲过了'}
        </button>
        <button
          className={'st-act' + (fav ? ' st-act--on' : '')}
          type="button"
          onClick={() => toggleStoryFav(st.id)}
        >
          <Icon name="heart" size={15} />
          {fav ? '已收藏' : '收藏'}
        </button>
      </div>

      <div className="st-nav">
        {prev ? (
          <button className="st-nav__btn st-nav__btn--prev" type="button" onClick={() => go('/story/picture/' + prev.sid)}>
            <Icon name="chevron" size={15} />
            <span className="st-nav__body">
              <span className="st-nav__cap">上一本</span>
              <span className="st-nav__name">{prev.title}</span>
            </span>
          </button>
        ) : (
          <span className="st-nav__btn st-nav__btn--off" aria-hidden="true" />
        )}
        {next ? (
          <button className="st-nav__btn st-nav__btn--next" type="button" onClick={() => go('/story/picture/' + next.sid)}>
            <span className="st-nav__body">
              <span className="st-nav__cap">下一本</span>
              <span className="st-nav__name">{next.title}</span>
            </span>
            <Icon name="chevron" size={15} />
          </button>
        ) : (
          <span className="st-nav__btn st-nav__btn--off" aria-hidden="true" />
        )}
      </div>

      <div className="note">
        <Icon name="info" />
        <span>
          朗读音频来自原站，播放需要联网。第一遍可以先放一遍让孩子看图，第二遍再跟着念 ——
          绘本的文字比故事短，但一句话要停一下，等他把图看完。
        </span>
      </div>

      <Disclaimer />
    </div>
  );
}
