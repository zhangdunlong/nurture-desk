import { useEffect, useState } from 'react';
import { Disclaimer, SectionHead, STORY_TABS, SubTabs, todayLabel } from '../ui/components';
import { Icon } from '../ui/icons';
import { birthOf, markStoryTold, storyFavs, storyTold, toggleStoryFav, useApp } from '../data/store';
import { gestationOf } from '../lib/derive';
import { STORIES, storiesOf, storyById } from '../lib/story/tales';
import { pictureCache } from '../data/picture';
import { fmtCN } from '../lib/date';
import {
  batchCount,
  charCount,
  dailyPicks,
  readingMinutes,
  stageName,
  stageNote,
  stageOf,
  stageRange,
  STORY_STAGES,
  STORY_TAGS,
  type Story,
  type StoryStage,
  type StoryTag,
} from '../lib/story/core';

/**
 * 当前该看哪一段。
 * 有出生记录按天龄切，没有就按孕周切 —— 与首页、成长页同一口径。
 * 预览日期被挪回孕期时 stageOf 会自行回落到孕周，这里不再判一次。
 */
function useStoryStage(): StoryStage {
  const s = useApp();
  const nb = birthOf(s.profile);
  const born = (nb && nb.bornAt) || (s.profile.birth && s.profile.birth.at) || '';
  const g = gestationOf(s.profile, s.today);
  return stageOf({ bornAt: born, weeks: g.weeks, today: s.today });
}

/** 故事卡：标题 + 开头一句 + 时长。开头只给一句 —— 给两句就等于把一半故事讲完了。
 *  角标只做「讲过 / 收藏」两件事：卡片已经有三行字了，再加一个就是第三件事。 */
function StoryCard({
  st,
  told,
  fav,
  onOpen,
}: {
  st: Story;
  told?: { n: number; last: string };
  fav?: boolean;
  onOpen: () => void;
}) {
  return (
    <button className="st-card" type="button" onClick={onOpen}>
      <span className="st-card__top">
        <span className="st-card__title">{st.title}</span>
        <span className="st-card__time">
          {told ? <span className="st-card__flag">讲过 {told.n} 次</span> : null}
          {fav ? <Icon name="heart" size={13} /> : null}
          <Icon name="clock" size={13} />
          {readingMinutes(st.paras)} 分钟
        </span>
      </span>
      <span className="st-card__peek">{st.paras[0]}</span>
      <span className="st-card__tags">
        {st.tags.map(function (t) {
          return (
            <span className="st-tag" key={t}>
              {t}
            </span>
          );
        })}
      </span>
    </button>
  );
}

export function StoryToday({ go }: { go: (path: string) => void }) {
  const s = useApp();
  const stage = useStoryStage();
  const pool = storiesOf(stage);
  const told = storyTold();
  const favs = storyFavs();
  /* 同一天内「换一批」只是把窗口往后挪一格，不落库：
     明天再来，日期本身已经把窗口挪过了，用户不必记得自己点过几次。 */
  const [offset, setOffset] = useState(0);
  /* 每天固定 3 篇。批次而不是滑动窗口：滑动窗口下明天的 3 篇里有 2 篇和今天重复，
     「每天都有不同故事」就成了空话（详见 lib/story/core.ts 的 dailyPicks）。 */
  const perDay = 3;
  const picked = dailyPicks(pool, s.today, perDay, offset);
  const batches = batchCount(pool.length, perDay);
  /* 这一批全讲过了才提示换一批：三篇里还剩一篇没讲，提示就是多余的噪音 */
  const allTold = picked.length > 0 && picked.every(function (st) { return !!told[st.id]; });

  /* 跨日之后「换一批」的偏移必须归零。
     偏移是当天的临时状态，昨天点过两次就停在第 3 批；如果第二天原样带过去，
     用户一打开就直接落在第 3 批，「今天这 3 篇」这一档就永远看不到了。
     日期由 store 在回到前台/每分钟检查后更新，这里只跟着它复位。 */
  useEffect(
    function () {
      setOffset(0);
    },
    [s.today]
  );

  return (
    <div className="page page--story">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">{todayLabel(s.today)}</div>
          <div className="topbar__title">今天讲这个</div>
        </div>
        <div className="topbar__actions">
          <button className="iconbtn" type="button" aria-label="全部故事" onClick={() => go('/story/all')}>
            <Icon name="book" size={19} />
          </button>
        </div>
      </div>

      <SubTabs items={STORY_TABS} label="故事" />

      <div className="st-stage">
        <div className="st-stage__top">
          <span className="st-stage__name">{stageName(stage)}</span>
          <span className="st-stage__range">{stageRange(stage)}</span>
        </div>
        <p className="st-stage__note">{stageNote(stage)}</p>
      </div>

      <div className="section">
        <SectionHead
          title={offset === 0 ? '今天这 ' + perDay + ' 篇' : '换的第 ' + (offset + 1) + ' 批'}
          sub={'按日期轮换 · 本段 ' + pool.length + ' 篇 / ' + batches + ' 批'}
          action="换一批"
          onAction={function () {
            // 池子为空时 batches 是 0，取模会得到 NaN —— 这种情况下按钮本来也不该有反应
            if (!batches) return;
            setOffset((offset + 1) % batches);
          }}
        />
        {picked.length ? (
          <div className="st-list">
            {picked.map(function (st) {
              return (
                <StoryCard
                  key={st.id}
                  st={st}
                  told={told[st.id]}
                  fav={favs.indexOf(st.id) >= 0}
                  onOpen={() => go('/story/' + st.id)}
                />
              );
            })}
          </div>
        ) : (
          <div className="empty">这一段还没有故事。</div>
        )}
        {allTold ? (
          <div className="note note--mild">
            <Icon name="check" />
            <span>这一批都讲过了。想听新的，点上面的「换一批」；想再讲一遍就照原样重来，重复本来就是孩子学语言的方式。</span>
          </div>
        ) : (
          <div className="note note--mild">
            <Icon name="info" />
            <span>
              今天这三篇和明天那三篇不重复；「换一批」是跳到本段的另一批，只在今天有效，明天照旧按日期走。
              本段转完一圈才会回头，回头的那几篇正好用来复习。
            </span>
          </div>
        )}
      </div>

      <div className="section">
        <SectionHead
          title="其他分段"
          sub="孩子长大后这一段会自己换过去；长篇按时间自取"
          action="看全部"
          onAction={() => go('/story/all')}
        />
        <div className="st-stages">
          {STORY_STAGES.map(function (sg) {
            const n = storiesOf(sg.key).length;
            return (
              <button
                className={'st-srow' + (sg.key === stage ? ' st-srow--on' : '')}
                type="button"
                key={sg.key}
                onClick={() => go('/story/all')}
              >
                <span className="st-srow__name">{sg.name}</span>
                <span className="st-srow__range">{sg.range}</span>
                <span className="st-srow__n">{n} 篇</span>
              </button>
            );
          })}
        </div>
      </div>

      <Disclaimer />
    </div>
  );
}

export function StoryAll({ go }: { go: (path: string) => void }) {
  const stage = useStoryStage();
  const [pick, setPick] = useState<StoryStage>(stage);
  /* 标签筛选与年龄段正交：一段里可能同时有「安抚」和「认知」，
     睡前想要安静的、白天想要动脑的，靠这一行就能缩小到能挑的程度。 */
  const [tag, setTag] = useState<StoryTag | ''>('');
  const told = storyTold();
  const favs = storyFavs();
  const all = storiesOf(pick);
  const pool = tag
    ? all.filter(function (s) {
        return s.tags.indexOf(tag) >= 0;
      })
    : all;
  const sg = STORY_STAGES.filter(function (x) {
    return x.key === pick;
  })[0];

  return (
    <div className="page page--story page--story-all">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">不必按年龄，想看哪段看哪段</div>
          <div className="topbar__title">全部故事</div>
        </div>
      </div>

      <SubTabs items={STORY_TABS} label="故事" />

      <div className="chips chips--wrap">
        {STORY_STAGES.map(function (x) {
          return (
            <button
              type="button"
              key={x.key}
              className={'chip' + (pick === x.key ? ' chip--on' : '')}
              onClick={() => {
                setPick(x.key);
                // 换段不清标签：一眼看不出「这一段没有这个标签」，会以为筛选坏了
                setTag('');
              }}
            >
              {x.name}
            </button>
          );
        })}
      </div>

      <div className="chips chips--wrap st-tagbar">
        <button type="button" className={'chip chip--tag' + (tag === '' ? ' chip--on' : '')} onClick={() => setTag('')}>
          全部
        </button>
        {STORY_TAGS.map(function (t) {
          return (
            <button
              type="button"
              key={t}
              className={'chip chip--tag' + (tag === t ? ' chip--on' : '')}
              onClick={() => setTag(tag === t ? '' : t)}
            >
              {t}
            </button>
          );
        })}
      </div>

      <div className="section">
        <SectionHead
          title={sg ? sg.name : ''}
          sub={(sg ? sg.range + ' · ' : '') + pool.length + ' 篇' + (tag ? ' · 只看「' + tag + '」' : '')}
        />
        {sg ? <p className="st-stage__note st-stage__note--flat">{sg.note}</p> : null}
        {pool.length ? (
          <div className="st-list">
            {pool.map(function (st) {
              return (
                <StoryCard
                  key={st.id}
                  st={st}
                  told={told[st.id]}
                  fav={favs.indexOf(st.id) >= 0}
                  onOpen={() => go('/story/' + st.id)}
                />
              );
            })}
          </div>
        ) : (
          <div className="empty">这一段没有「{tag}」的故事，换一个标签试试。</div>
        )}
      </div>

      <Disclaimer />
    </div>
  );
}

export function StoryMine({ go }: { go: (path: string) => void }) {
  const told = storyTold();
  const favs = storyFavs();
  const favList = STORIES.filter(function (st) {
    return favs.indexOf(st.id) >= 0;
  });
  /* 最近讲过：按最后一次的日期倒序，只留 12 篇 —— 这个页面的用途是「再讲一遍」，
     不是档案。真要看全部记录，事件流里有。 */
  const recent = STORIES.filter(function (st) {
    return !!told[st.id];
  })
    .sort(function (a, b) {
      const x = told[a.id].last;
      const y = told[b.id].last;
      return x < y ? 1 : x > y ? -1 : 0;
    })
    .slice(0, 12);

  /* 绘本收藏单列一段：两类收藏的 id 不在一张表里（sc-0087 这种前缀就是区分），
     混着列会让人点进去才发现是另一种版面。这里同步读缓存，不再发一次请求 ——
     没打开过有声绘本这一页时缓存是空的，那一段就不出现，不写「加载中」占位。 */
  const picCache = pictureCache();
  const picFav = picCache
    ? picCache.stories.filter(function (x) {
        return favs.indexOf(x.id) >= 0;
      })
    : [];

  return (
    <div className="page page--story page--story-mine">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">孩子爱听的，不用每次翻</div>
          <div className="topbar__title">常讲</div>
        </div>
      </div>

      <SubTabs items={STORY_TABS} label="故事" />

      <div className="section">
        <SectionHead
          title="收藏"
          sub={favList.length ? favList.length + ' 篇' : '还没有收藏'}
          action="去挑"
          onAction={() => go('/story/all')}
        />
        {favList.length ? (
          <div className="st-list">
            {favList.map(function (st) {
              return (
                <StoryCard
                  key={st.id}
                  st={st}
                  told={told[st.id]}
                  fav
                  onOpen={() => go('/story/' + st.id)}
                />
              );
            })}
          </div>
        ) : (
          <div className="empty">
            打开任一篇，读到最后有「收藏」；收藏过的会排在这里，想再听一遍不用去池子里翻。
          </div>
        )}
      </div>

      <div className="section">
        <SectionHead
          title="最近讲过"
          sub={recent.length ? '按最近一次讲的时间排' : '还没有记录'}
        />
        {recent.length ? (
          <div className="st-list">
            {recent.map(function (st) {
              return (
                <StoryCard
                  key={st.id}
                  st={st}
                  told={told[st.id]}
                  fav={favs.indexOf(st.id) >= 0}
                  onOpen={() => go('/story/' + st.id)}
                />
              );
            })}
          </div>
        ) : (
          <div className="empty">
            讲完一篇，在详情页底部点「讲过了」，这里就会记下来：讲了几次、最近是哪天。
          </div>
        )}
      </div>

      {picFav.length ? (
        <div className="section">
          <SectionHead
            title="收藏的绘本"
            sub={picFav.length + ' 本 · 来自有声绘本'}
            action="去绘本库"
            onAction={() => go('/story/picture')}
          />
          <div className="st-list">
            {picFav.map(function (x) {
              return (
                <button
                  className="pic-card"
                  type="button"
                  key={x.id}
                  onClick={() => go('/story/picture/' + x.sid)}
                >
                  <span className="pic-card__top">
                    <span className="pic-card__title">{x.title}</span>
                    <span className="pic-card__time">
                      <Icon name="bell" size={13} />
                      {x.pages.length} 页
                    </span>
                  </span>
                  <span className="pic-card__peek">{x.pages[0] ? x.pages[0].text : ''}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="note note--mild">
        <Icon name="info" />
        <span>
          记录只存在你的账号里，双亲一起看。「讲过了」不会改变每天推哪几篇 —— 那由日期算，换设备也一样；
          这里只是让你知道哪些已经讲过，不用重复，也知道哪些他最爱听。
        </span>
      </div>

      <Disclaimer />
    </div>
  );
}

export function StoryDetail({ id, go }: { id: string; go: (path: string) => void }) {
  const s = useApp();
  const st = storyById(id);

  if (!st) {
    return (
      <div className="page page--story">
        <div className="topbar">
          <div>
            <div className="topbar__eyebrow">故事</div>
            <div className="topbar__title">没找到这一篇</div>
          </div>
        </div>
        <div className="empty">链接里的编号对不上，可能是抄的时候漏了一位。</div>
        <button className="btn btn--block" type="button" onClick={() => go('/story/all')}>
          回全部故事
        </button>
        <Disclaimer />
      </div>
    );
  }

  /* 上一篇 / 下一篇按同一阶段的池子顺序走，不跨阶段：
     2 岁孩子翻到胎教那一段没有意义，而「下一篇」正是连着讲时最常按的那一下。 */
  const pool = storiesOf(st.stage);
  const idx = pool.map(function (x) {
    return x.id;
  }).indexOf(st.id);
  const prev = idx > 0 ? pool[idx - 1] : null;
  const next = idx >= 0 && idx < pool.length - 1 ? pool[idx + 1] : null;

  const told = storyTold()[st.id];
  const fav = storyFavs().indexOf(st.id) >= 0;
  /* 用 s.today 而不是 realToday：「今天讲过」这句话是给人看的，
     预览把日期挪走时它也该跟着挪 */
  const toldNow = told ? told.last === s.today : false;

  return (
    <div className="page page--story page--story-detail">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">
            {stageName(st.stage)} · {stageRange(st.stage)}
          </div>
          <div className="topbar__title">{st.title}</div>
        </div>
        <div className="topbar__actions">
          <button className="iconbtn" type="button" aria-label="回故事列表" onClick={() => go('/story')}>
            <Icon name="book" size={19} />
          </button>
        </div>
      </div>

      <div className="st-meta">
        <span className="st-meta__item">
          <Icon name="clock" size={14} /> 约 {readingMinutes(st.paras)} 分钟
        </span>
        <span className="st-meta__item">{charCount(st.paras)} 字</span>
        <span className="st-meta__item">{st.paras.length} 段</span>
        {told ? (
          <span className="st-meta__item">
            <Icon name="check" size={14} /> 讲过 {told.n} 次 · {fmtCN(told.last, false)}
          </span>
        ) : null}
      </div>

      {/* 念法放在正文之前：讲的人一眼看到要做什么（指哪、在哪停），
          等念到一半再往上翻，那一页早就划走了。 */}
      {st.tip ? (
        <div className="st-tip">
          <span className="st-tip__cap">怎么念</span>
          <span className="st-tip__text">{st.tip}</span>
        </div>
      ) : null}

      <div className="st-read">
        {st.paras.map(function (p, i) {
          return (
            <p className="st-read__p" key={st.id + '-' + i}>
              {p}
            </p>
          );
        })}
      </div>

      {/* 两个动作放在正文之后：读完才是点「讲过了」的时机。
          放在页首会变成「还没讲就先记账」，也挤掉了念法条的位置。 */}
      <div className="st-acts">
        <button className={'st-act' + (toldNow ? ' st-act--done' : '')} type="button" onClick={() => markStoryTold(st.id)}>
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

      {st.ask && st.ask.length ? (
        <div className="st-ask">
          <div className="st-ask__title">
            <Icon name="info" size={15} /> 讲完可以问
          </div>
          {st.ask.map(function (q) {
            return (
              <div className="st-ask__q" key={q}>
                {q}
              </div>
            );
          })}
          <div className="st-ask__hint">答案不重要，愿意想才重要。他答得离谱也不要纠正。</div>
        </div>
      ) : null}

      <p className="st-stage__note st-stage__note--flat">讲法：{stageNote(st.stage)}</p>

      <div className="st-nav">
        {prev ? (
          <button className="st-nav__btn st-nav__btn--prev" type="button" onClick={() => go('/story/' + prev.id)}>
            <Icon name="chevron" size={15} />
            <span className="st-nav__body">
              <span className="st-nav__cap">上一篇</span>
              <span className="st-nav__name">{prev.title}</span>
            </span>
          </button>
        ) : (
          <span className="st-nav__btn st-nav__btn--off" aria-hidden="true" />
        )}
        {next ? (
          <button className="st-nav__btn st-nav__btn--next" type="button" onClick={() => go('/story/' + next.id)}>
            <span className="st-nav__body">
              <span className="st-nav__cap">下一篇</span>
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
          出处：{st.from}。这些故事用于陪伴与语言启蒙，不涉及任何医疗判断；孩子若在听的过程中明显抗拒，停下比讲完重要。
        </span>
      </div>

      <Disclaimer />
    </div>
  );
}
