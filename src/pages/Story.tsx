import { useEffect, useMemo, useRef, useState } from 'react';
import { StoryReadBar, useStoryReader } from '../ui/story-reader';
import { Disclaimer, SectionHead, STORY_TABS, SubTabs, todayLabel } from '../ui/components';
import { Icon } from '../ui/icons';
import {
  birthOf,
  canWrite,
  getState,
  markStoryTold,
  storyFavs,
  storyTold,
  toggleStoryFav,
  useApp,
} from '../data/store';
import { gestationOf } from '../lib/derive';
import { STORIES, storiesOf, storyById, weeklyPoolOf } from '../lib/story/tales';
import { nextSeriesOf, seriesByKey, seriesOfStage, type StorySeries } from '../lib/story/tales/series';
import { pictureCache } from '../data/picture';
import { fmtCN } from '../lib/date';
import {
  batchCount,
  charCount,
  dayNumber,
  originOf,
  readingMinutes,
  stageName,
  stageNote,
  stageOf,
  stageRange,
  STORY_ORIGINS,
  STORY_STAGES,
  STORY_TAGS,
  weeklyPick,
  type Story,
  type StoryOrigin,
  type StoryStage,
  type StoryTag,
} from '../lib/story/core';
import { dayCount, tallyOn, toldToday } from '../lib/story/marks';
import {
  appendPicks,
  firstPicks,
  PER_ROUND,
  planTotalMinutes,
  relistenPicks,
  replaceUnstarted,
} from '../lib/story/plan';
import {
  defaultStoryStore,
  makePlan,
  planKeyOf,
  planScopeKey,
  prunePlan,
  type StoryPlan,
  type StorySource,
} from '../lib/story/playlist';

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

/** 当前账号 + 家庭 + 宝宝 + 分段 + 展示日期（预览单独标记）的隔离信息 */
function useStoryScope() {
  const s = useApp();
  const stage = useStoryStage();
  const pool = storiesOf(stage);
  const baby =
    s.profile.babies && s.profile.babies.length
      ? s.profile.activeBabyId || s.profile.babies[0].id || ''
      : '';
  const scope = planScopeKey({
    phase: s.phase,
    user: s.user ? s.user.username : '',
    household: s.household ? s.household.id || 'h0' : '',
    baby: baby,
    stage: stage,
    date: s.today,
    preview: !!s.previewDate,
  });
  return { s: s, stage: stage, pool: pool, scope: scope };
}

function idsOf(list: Story[]): string[] {
  return list.map(function (st) {
    return st.id;
  });
}

/** 校验缓存里的故事 ID 是否仍然存在（跨分段故事单也用全库校验） */
const ALL_IDS: string[] = STORIES.map(function (st) {
  return st.id;
});

function canRecordFor(preview: string | null): boolean {
  return canWrite() && !preview;
}

function storyList(ids: string[]): Story[] {
  const out: Story[] = [];
  ids.forEach(function (id) {
    const st = storyById(id);
    if (st) out.push(st);
  });
  return out;
}

function loadPlan(scope: string, source: StorySource, ref: string, validIds: string[]): StoryPlan | null {
  return prunePlan(defaultStoryStore.readPlan(planKeyOf(scope, source, ref)), validIds);
}

function savePlan(scope: string, plan: StoryPlan): void {
  defaultStoryStore.writePlan(planKeyOf(scope, plan.source, plan.ref), plan);
}

function saveCtx(scope: string, id: string, source: StorySource, ref: string): void {
  defaultStoryStore.writeCtx(scope, { id: id, source: source, ref: ref });
}

/** 从列表进入详情：沿用已有故事单（若仍含这篇），否则按当前来源列表新建一份。 */
function openFromList(args: {
  scope: string;
  poolIds: string[];
  orderIds: string[];
  source: StorySource;
  ref?: string;
  id: string;
  go: (path: string) => void;
  plan?: StoryPlan;
}): void {
  const ref = args.ref || '';
  const key = planKeyOf(args.scope, args.source, ref);
  let plan = args.plan ? prunePlan(args.plan, args.poolIds) : prunePlan(defaultStoryStore.readPlan(key), args.poolIds);
  if (!plan || plan.ids.indexOf(args.id) < 0) {
    const order = args.orderIds.filter(function (id) {
      return args.poolIds.indexOf(id) >= 0;
    });
    plan = makePlan(order.length ? order : [args.id], args.source, ref, 0);
  }
  plan = {
    ...plan,
    cur: args.id,
    skipped: plan.skipped.filter(function (x) {
      return x !== args.id;
    }),
  };
  savePlan(args.scope, plan);
  saveCtx(args.scope, args.id, args.source, ref);
  args.go('/story/' + args.id);
}

function listPathOf(source: StorySource, stage: StoryStage, ref: string): string {
  if (source === 'all') {
    /* ref 形如 'P1' 或 'P1~安抚'：带着所看分段与标签回去，别退回孩子当前分段 */
    const parts = ref.split('~');
    const sp = parts[0] || '';
    const tg = STORY_TAGS.indexOf(parts[1] as StoryTag) >= 0 ? parts[1] : '';
    const og = STORY_ORIGINS.indexOf(parts[2] as StoryOrigin) >= 0 ? parts[2] : '';
    const stg =
      sp && STORY_STAGES.some(function (x) { return x.key === sp; }) ? (sp as StoryStage) : stage;
    return (
      '/story/all?stage=' +
      stg +
      (tg ? '&tag=' + encodeURIComponent(tg) : '') +
      (og ? '&origin=' + encodeURIComponent(og) : '')
    );
  }
  if (source === 'fav' || source === 'mine') return '/story/mine';
  if (source === 'series') return '/story/all?stage=' + stage;
  if (source === 'bare') return '/story/all?stage=' + stage;
  /* 'week' 与 'today' 一样回到「今天讲这个」：本周固定篇的入口就在那一页 */
  return '/story';
}

function parseQuery(qs?: string): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = String(qs || '').replace(/^\?/, '');
  if (!raw) return out;
  raw.split('&').forEach(function (pair) {
    if (!pair) return;
    const i = pair.indexOf('=');
    const k = i >= 0 ? pair.slice(0, i) : pair;
    const v = i >= 0 ? pair.slice(i + 1) : '';
    try {
      out[decodeURIComponent(k)] = decodeURIComponent(v);
    } catch (e) {
      out[k] = v;
    }
  });
  return out;
}

/** 故事卡：标题 + 开头一句 + 时长。开头只给一句 —— 给两句就等于把一半故事讲完了。
 *  角标只做「讲过 / 收藏」两件事：卡片已经有三行字了，再加一个就是第三件事。 */
function StoryCard({
  st,
  told,
  fav,
  skipped,
  cur,
  onOpen,
}: {
  st: Story;
  told?: { n: number; last: string };
  fav?: boolean;
  skipped?: boolean;
  cur?: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      className={'st-card' + (cur ? ' st-card--cur' : '') + (skipped ? ' st-card--skip' : '')}
      type="button"
      data-story-id={st.id}
      onClick={onOpen}
    >
      <span className="st-card__top">
        <span className="st-card__title">{st.title}</span>
        <span className="st-card__time">
          {cur ? <span className="st-card__mark st-card__mark--cur">接着讲</span> : null}
          {skipped ? <span className="st-card__mark st-card__mark--skip">跳过了</span> : null}
          {told ? <span className="st-card__flag">讲过 {told.n} 次</span> : null}
          {fav ? <Icon name="heart" size={13} /> : null}
          <Icon name="clock" size={13} />
          {readingMinutes(st.paras)} 分钟
        </span>
      </span>
      <span className="st-card__peek">{st.paras[0]}</span>
      <span className="st-card__tags">
        <span className={'st-tag st-tag--origin' + (originOf(st.from) === '改编' ? ' st-tag--adapt' : '')}>
          {originOf(st.from)}
        </span>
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
  const { s, stage, pool, scope } = useStoryScope();
  const poolIds = useMemo(
    function () {
      return idsOf(pool);
    },
    [stage]
  );
  const told = storyTold();
  const favs = storyFavs();
  const [tick, setTick] = useState(0);
  const plan = useMemo(
    function () {
      const stored = loadPlan(scope, 'today', '', poolIds);
      if (stored) return stored;
      return makePlan(idsOf(firstPicks(pool, s.today, told, PER_ROUND)), 'today', '', 0);
    },
    [scope, poolIds, s.today, tick]
  );
  const items = storyList(plan.ids);
  /* 本周固定篇：胎教两段才有。同一篇连念 7 天，周一换 —— 见 core.ts weeklyPick 的注释。 */
  const weekly = useMemo(
    function () {
      return weeklyPick(weeklyPoolOf(stage), s.today);
    },
    [stage, s.today]
  );
  const weekDay = (((dayNumber(s.today) % 7) + 7) % 7) + 1;
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const [flashId, setFlashId] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [notice, setNotice] = useState('');

  /* 跨日 / 换号 / 换宝宝 / 换分段后收起折叠与提示，故事单随 scope 重新取 */
  useEffect(
    function () {
      setExpanded(false);
      setNotice('');
      setFlashId('');
    },
    [scope]
  );

  /* 追加后把新增首篇带到可见位置，不改变当前篇（不抢走正在读的进度） */
  useEffect(
    function () {
      if (!flashId) return;
      const el = sectionRef.current ? sectionRef.current.querySelector('[data-story-id="' + flashId + '"]') : null;
      if (el && typeof (el as HTMLElement).scrollIntoView === 'function') {
        (el as HTMLElement).scrollIntoView({ block: 'center' });
      }
    },
    [flashId, tick]
  );

  function commit(next: StoryPlan) {
    savePlan(scope, next);
    setTick(function (n) {
      return n + 1;
    });
  }

  const tally = tallyOn(told, s.today);
  const batches = batchCount(pool.length, PER_ROUND);
  const totalMin = planTotalMinutes(items);
  const untoldItems = items.filter(function (st) {
    return !toldToday(told, st.id, s.today);
  });
  const toldItems = items.filter(function (st) {
    return toldToday(told, st.id, s.today);
  });

  /* 追加候选：候选足够时避开昨天实讲、避开明日基础三篇 */
  const appendNext = appendPicks(pool, s.today, told, plan.ids, PER_ROUND);
  const noMore = appendNext.length === 0;

  /* 主按钮要讲哪一篇：当前篇没讲就接着它；否则故事单里下一篇没讲的；都没有就追加后的首篇 */
  let target: Story | null = null;
  let pendingAppend: Story[] = [];
  const curStory = plan.cur ? storyById(plan.cur) : null;
  if (curStory && !toldToday(told, curStory.id, s.today)) target = curStory;
  if (!target) {
    const nextUntold = untoldItems.filter(function (st) {
      return st.id !== plan.cur;
    })[0];
    target = nextUntold || untoldItems[0] || null;
  }
  if (!target && appendNext.length) {
    pendingAppend = appendNext;
    target = appendNext[0];
  }
  const started = !!plan.cur || plan.skipped.length > 0 || tally.times > 0;
  const startLabel = !target
    ? ''
    : plan.cur && target.id === plan.cur
      ? '接着讲《' + target.title + '》'
      : started
        ? '接着讲《' + target.title + '》'
        : '开始讲';

  function onStart() {
    if (!target) return;
    let next = plan;
    if (pendingAppend.length) {
      next = { ...plan, ids: plan.ids.concat(idsOf(pendingAppend)) };
    }
    next = {
      ...next,
      cur: target.id,
      skipped: next.skipped.filter(function (x) {
        return x !== target.id;
      }),
    };
    commit(next);
    saveCtx(scope, target.id, 'today', '');
    go('/story/' + target.id);
  }

  function onAppend() {
    const add = appendPicks(pool, s.today, told, plan.ids, PER_ROUND);
    if (!add.length) {
      setNotice('本段今天已经选完了。可以点「再讲一轮」主动重听，或换一个分段。');
      return;
    }
    const next = { ...plan, ids: plan.ids.concat(idsOf(add)) };
    savePlan(scope, next);
    setNotice('又添了 ' + add.length + ' 篇，下一篇接着《' + add[0].title + '》。');
    setFlashId(add[0].id);
    setTick(function (n) {
      return n + 1;
    });
  }

  function onReplace() {
    const r = replaceUnstarted({
      pool: pool,
      ymd: s.today,
      told: told,
      items: items,
      cur: plan.cur,
      batch: plan.batch,
    });
    if (!r.changed) {
      setNotice('本段今天已经选完了（后面没有新的候选）。可以点「再讲一轮」主动重听，或换一个分段。');
      return;
    }
    const keptIds = idsOf(r.items);
    const next: StoryPlan = {
      ...plan,
      ids: keptIds,
      batch: r.batch,
      skipped: plan.skipped.filter(function (id) {
        return keptIds.indexOf(id) >= 0;
      }),
    };
    savePlan(scope, next);
    const flash = r.items.filter(function (st) {
      return st.id !== plan.cur && dayCount(told, st.id, s.today) === 0;
    })[0];
    setFlashId(flash ? flash.id : '');
    setNotice(r.exhausted ? '本段今天已经选完了（新的候选已经发完）。可以在这一单里重听，或换一个分段。' : '');
    setTick(function (n) {
      return n + 1;
    });
  }

  function onReplay() {
    const again = relistenPicks(pool, s.today, told, PER_ROUND);
    if (!again.length) return;
    const next = makePlan(idsOf(again), 'today', '', 0);
    savePlan(scope, next);
    setExpanded(false);
    setNotice('主动重听一轮：可以按新的顺序再讲，今天讲过的次数都还留着。');
    setTick(function (n) {
      return n + 1;
    });
  }

  function onCard(id: string) {
    openFromList({
      scope: scope,
      poolIds: poolIds,
      orderIds: plan.ids,
      source: 'today',
      ref: '',
      id: id,
      go: go,
      plan: plan,
    });
  }

  function onOtherStage(key: StoryStage) {
    go('/story/all?stage=' + key);
  }

  /* 固定篇单独走一份故事单（source 'week'）：只有这一篇，念完就是念完，
     不会混进「今天这三篇」的轮换里，也就不会被「换一批」冲掉。 */
  function onWeek(id: string) {
    openFromList({
      scope: scope,
      poolIds: poolIds,
      orderIds: [id],
      source: 'week',
      ref: '',
      id: id,
      go: go,
    });
  }

  const fold = toldItems.length >= 2 && untoldItems.length > 0;
  const visible = fold ? untoldItems : items;

  return (
    <div className="page page--story">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">{todayLabel(s.today)}</div>
          <h1 className="topbar__title">今天讲这个</h1>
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

      {weekly ? (
        <div className="st-week" data-story-week={weekly.id}>
          <div className="st-week__top">
            <span className="st-week__tag">本周固定篇</span>
            <span className="st-week__when">周一换 · 本周第 {weekDay} 天</span>
          </div>
          <button className="st-week__btn" type="button" data-story-week-go="1" onClick={() => onWeek(weekly.id)}>
            <span className="st-week__title">{weekly.title}</span>
            <span className="st-week__meta">
              约 {readingMinutes(weekly.paras)} 分钟 · {weekly.tags.join(' / ')}
            </span>
          </button>
          <p className="st-week__note">这一篇这周每天都念，别换。胎教能起作用的只有「同一段反复听」。</p>
        </div>
      ) : null}

      <div className="st-plan" data-story-plan="today" data-scope={scope} data-batch={plan.batch}>
        <div className="st-plan__acts">
          {target ? (
            <button className="st-start" type="button" data-story-start="1" onClick={onStart}>
              <Icon name="book" size={18} />
              <span>{startLabel}</span>
            </button>
          ) : (
            <button className="st-start st-start--off" type="button" data-story-start="1" onClick={onReplay}>
              <Icon name="book" size={18} />
              <span>再讲一轮</span>
            </button>
          )}
          <button className="st-add" type="button" data-story-add="1" onClick={onAppend}>
            <Icon name="plus" size={16} />
            <span>再来三篇</span>
          </button>
        </div>
        {tally.times > 0 ? (
          <div className="st-tally" data-story-tally={tally.stories + '-' + tally.times}>
            <Icon name="check" size={14} />
            <span>
              今天已讲 {tally.stories} 篇 · {tally.times} 次
            </span>
          </div>
        ) : null}
        {!canRecordFor(s.previewDate) ? (
          <div className="st-ro" data-story-ro="1">
            <Icon name="info" size={14} />
            <span>{readOnlyText(s.previewDate)}</span>
          </div>
        ) : null}
      </div>

      <div className="section" ref={sectionRef}>
        <SectionHead
          title={'今天这 ' + plan.ids.length + ' 篇'}
          sub={
            '按日期轮换 · 本段 ' +
            pool.length +
            ' 篇 / ' +
            batches +
            ' 批 · 约 ' +
            totalMin +
            ' 分钟' +
            (plan.batch > 0 ? ' · 第 ' + (plan.batch + 1) + ' 批' : '')
          }
          action="换一批"
          onAction={onReplace}
        />
        {items.length ? (
          <div className="st-list">
            {visible.map(function (st) {
              return (
                <StoryCard
                  key={st.id}
                  st={st}
                  told={told[st.id]}
                  fav={favs.indexOf(st.id) >= 0}
                  skipped={plan.skipped.indexOf(st.id) >= 0}
                  cur={plan.cur === st.id && !toldToday(told, st.id, s.today)}
                  onOpen={() => onCard(st.id)}
                />
              );
            })}
            {fold ? (
              <div className="st-fold">
                <button
                  className="st-fold__btn"
                  type="button"
                  aria-expanded={expanded}
                  data-story-fold="1"
                  onClick={() => setExpanded(!expanded)}
                >
                  <Icon name="check" size={14} />
                  <span>已讲 {toldItems.length} 篇</span>
                  <span className="st-fold__hint">{expanded ? '收起' : '点开再听'}</span>
                </button>
                {expanded ? (
                  <div className="st-list st-list--fold">
                    {toldItems.map(function (st) {
                      return (
                        <StoryCard
                          key={st.id}
                          st={st}
                          told={told[st.id]}
                          fav={favs.indexOf(st.id) >= 0}
                          skipped={plan.skipped.indexOf(st.id) >= 0}
                          onOpen={() => onCard(st.id)}
                        />
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="empty">这一段还没有故事。</div>
        )}

        {notice ? (
          <div className="note note--mild st-notice" data-story-notice="1" role="status">
            <Icon name="info" />
            <span>{notice}</span>
          </div>
        ) : null}
        {noMore ? (
          <div className="note note--mild st-done" data-story-done="1">
            <Icon name="info" />
            <span>
              本段今天已经选完了。想再听，可以点上面的「再讲一轮」主动重听（次数与历史都保留），或换一个分段；也可以回到列表里点开跳过的篇目。
            </span>
          </div>
        ) : (
          <div className="note note--mild">
            <Icon name="info" />
            <span>
              默认三篇，点「再来三篇」会原地加三篇，不会打断正在讲的这一篇。今天这三篇和明天的基础三篇不重复；想换的只是还没开始的那几篇，「换一批」不会清掉已讲和正在讲的。
            </span>
          </div>
        )}
        <div className="st-replayrow">
          <button className="st-replay" type="button" data-story-replay="1" onClick={onReplay}>
            <Icon name="refresh" size={14} />
            <span>再讲一轮</span>
          </button>
          <span className="st-replay__hint">主动重听：从最早没讲过的轮回来，今天讲过的次数都留着。</span>
        </div>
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
                data-stage-row={sg.key}
                onClick={() => onOtherStage(sg.key)}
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

function readOnlyText(preview: string | null): string {
  if (preview) return '预览日期下只浏览、不写入讲述记录；点「下一篇」继续读，不会记成已讲。';
  return '只读账号可以浏览、连读并保留本地阅读位置，但不写入讲述记录；点「下一篇」继续读。';
}

/* ---------- 全部故事 ---------- */

let allScroll = { key: '', y: 0 };

export function StoryAll({ go, qs }: { go: (path: string) => void; qs?: string }) {
  const { stage, scope } = useStoryScope();
  const query = parseQuery(qs);
  const qStage = query.stage && STORY_STAGES.some(function (x) { return x.key === query.stage; }) ? (query.stage as StoryStage) : '';
  const qTag = query.tag && STORY_TAGS.indexOf(query.tag as StoryTag) >= 0 ? (query.tag as StoryTag) : '';
  const qOrigin =
    query.origin && STORY_ORIGINS.indexOf(query.origin as StoryOrigin) >= 0 ? (query.origin as StoryOrigin) : '';
  const [pick, setPick] = useState<StoryStage>(qStage || stage);
  /* 标签筛选与年龄段正交：一段里可能同时有「安抚」和「认知」，
     睡前想要安静的、白天想要动脑的，靠这一行就能缩小到能挑的程度。 */
  const [tag, setTag] = useState<StoryTag | ''>(qTag);
  /* 来源（原创 / 改编）是第三个维度，与年龄段、标签都正交：
     「改编」集中在 Y2/Y3/LONG，「原创」集中在孕期到 Y1，挑的时候能和标签叠加。 */
  const [origin, setOrigin] = useState<StoryOrigin | ''>(qOrigin);
  const told = storyTold();
  const favs = storyFavs();

  useEffect(
    function () {
      if (qStage) setPick(qStage);
      setTag(qTag);
      setOrigin(qOrigin);
    },
    [qs]
  );

  const all = storiesOf(pick);
  const filtered = all.filter(function (st) {
    if (tag && st.tags.indexOf(tag) < 0) return false;
    if (origin && originOf(st.from) !== origin) return false;
    return true;
  });
  const sg = STORY_STAGES.filter(function (x) {
    return x.key === pick;
  })[0];
  const poolIds = idsOf(all);
  const currentKey = pick + '|' + (tag || '') + '|' + (origin || '');
  /** 列表来源写进 ref：'Y3' / 'Y3~勇气' / 'Y3~~改编' / 'Y3~勇气~原创'（与老格式兼容） */
  function allRef(sp: StoryStage, tg: StoryTag | '', og: StoryOrigin | ''): string {
    if (!tg && !og) return sp;
    return sp + '~' + (tg || '') + '~' + (og || '');
  }

  /* 返回本页时恢复筛选与滚动位置：筛选在 URL 上，位置记在本模块里（按筛选键匹配） */
  const restoredRef = useRef('');
  useEffect(
    function () {
      if (allScroll.key === currentKey && allScroll.y > 0 && restoredRef.current !== currentKey) {
        restoredRef.current = currentKey;
        window.requestAnimationFrame(function () {
          window.scrollTo(0, allScroll.y);
        });
      }
    },
    [currentKey]
  );

  function goAll(nextPick: StoryStage, nextTag: StoryTag | '', nextOrigin: StoryOrigin | '') {
    go(
      '/story/all?stage=' +
        nextPick +
        (nextTag ? '&tag=' + encodeURIComponent(nextTag) : '') +
        (nextOrigin ? '&origin=' + encodeURIComponent(nextOrigin) : '')
    );
  }

  function pickStage(key: StoryStage) {
    // 换段不清标签的旧行为会看不出这一段没有该标签；这里直接重置标签与来源，回到全部
    setPick(key);
    setTag('');
    setOrigin('');
    goAll(key, '', '');
  }

  function pickTag(t: StoryTag | '') {
    const next = tag === t ? '' : t;
    setTag(next);
    goAll(pick, next, origin);
  }

  function pickOrigin(o: StoryOrigin | '') {
    const next = origin === o ? '' : o;
    setOrigin(next);
    goAll(pick, tag, next);
  }

  function openCard(id: string) {
    allScroll = { key: currentKey, y: window.scrollY };
    const listIds = idsOf(filtered);
    const ref = allRef(pick, tag, origin);
    openFromList({
      scope: scope,
      poolIds: poolIds,
      orderIds: listIds,
      source: 'all',
      ref: ref,
      id: id,
      go: go,
    });
  }

  function openSeries(sr: StorySeries) {
    allScroll = { key: currentKey, y: window.scrollY };
    const valid = sr.ids.filter(function (id) {
      return !!storyById(id);
    });
    if (!valid.length) return;
    const plan = makePlan(valid, 'series', sr.key, 0);
    plan.cur = valid[0];
    savePlan(scope, plan);
    saveCtx(scope, valid[0], 'series', sr.key);
    go('/story/' + valid[0]);
  }

  const seriesList = pick === 'P1' && !tag && !origin ? seriesOfStage('P1') : [];
  const filterBits: string[] = [];
  if (tag) filterBits.push('只看「' + tag + '」');
  if (origin) filterBits.push('只看' + origin);

  return (
    <div className="page page--story page--story-all">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">不必按年龄，想看哪段看哪段</div>
          <h1 className="topbar__title">全部故事</h1>
        </div>
      </div>

      <SubTabs items={STORY_TABS} label="故事" />

      <div className="chips chips--wrap">
        {STORY_STAGES.map(function (x) {
          return (
            <button
              type="button"
              key={x.key}
              data-stage-chip={x.key}
              className={'chip' + (pick === x.key ? ' chip--on' : '')}
              onClick={() => pickStage(x.key)}
            >
              {x.name}
            </button>
          );
        })}
      </div>

      <div className="chips chips--wrap st-tagbar">
        <button type="button" className={'chip chip--tag' + (tag === '' ? ' chip--on' : '')} onClick={() => pickTag('')}>
          全部
        </button>
        {STORY_TAGS.map(function (t) {
          return (
            <button
              type="button"
              key={t}
              className={'chip chip--tag' + (tag === t ? ' chip--on' : '')}
              onClick={() => pickTag(t)}
            >
              {t}
            </button>
          );
        })}
      </div>

      <div className="chips chips--wrap st-orgbar">
        <button
          type="button"
          className={'chip chip--org' + (origin === '' ? ' chip--on' : '')}
          data-origin-chip="全部"
          onClick={() => pickOrigin('')}
        >
          全部来源
        </button>
        {STORY_ORIGINS.map(function (o) {
          return (
            <button
              type="button"
              key={o}
              className={'chip chip--org' + (origin === o ? ' chip--on' : '')}
              data-origin-chip={o}
              onClick={() => pickOrigin(o)}
            >
              {o}
            </button>
          );
        })}
      </div>

      {seriesList.length ? (
        <div className="section st-series-sec">
          <SectionHead title="原创系列" sub="四组三篇 · 点进去按顺序读，组末接着下一组" />
          <div className="st-series">
            {seriesList.map(function (sr, i) {
              const names = sr.ids
                .map(function (id) {
                  const st = storyById(id);
                  return st ? st.title : '';
                })
                .filter(Boolean);
              return (
                <button
                  className="st-series__card"
                  type="button"
                  key={sr.key}
                  data-series={sr.key}
                  onClick={() => openSeries(sr)}
                >
                  <span className="st-series__no">第 {i + 1} 组</span>
                  <span className="st-series__title">{sr.title}</span>
                  <span className="st-series__names">{names.join(' ／ ')}</span>
                  <span className="st-series__hint">三篇 · 按顺序读</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="section">
        <SectionHead
          title={sg ? sg.name : ''}
          sub={(sg ? sg.range + ' · ' : '') + filtered.length + ' 篇' + (filterBits.length ? ' · ' + filterBits.join(' · ') : '')}
        />
        {sg ? <p className="st-stage__note st-stage__note--flat">{sg.note}</p> : null}
        {filtered.length ? (
          <div className="st-list">
            {filtered.map(function (st) {
              return (
                <StoryCard
                  key={st.id}
                  st={st}
                  told={told[st.id]}
                  fav={favs.indexOf(st.id) >= 0}
                  onOpen={() => openCard(st.id)}
                />
              );
            })}
          </div>
        ) : (
          <div className="empty">
            {tag && origin
              ? '这一段没有同时满足「' + origin + '」和「' + tag + '」的故事，换一个筛选试试。'
              : origin
                ? '这一段没有「' + origin + '」的故事，换一种来源试试。'
                : '这一段没有「' + tag + '」的故事，换一个标签试试。'}
          </div>
        )}
      </div>

      <Disclaimer />
    </div>
  );
}

/* ---------- 常讲 ---------- */

export function StoryMine({ go }: { go: (path: string) => void }) {
  const { scope } = useStoryScope();
  const told = storyTold();
  const favs = storyFavs();
  const poolIds = ALL_IDS;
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

  function openFav(id: string) {
    openFromList({
      scope: scope,
      poolIds: poolIds,
      orderIds: idsOf(favList),
      source: 'fav',
      ref: '',
      id: id,
      go: go,
    });
  }

  function openRecent(id: string) {
    openFromList({
      scope: scope,
      poolIds: poolIds,
      orderIds: idsOf(recent),
      source: 'mine',
      ref: '',
      id: id,
      go: go,
    });
  }

  return (
    <div className="page page--story page--story-mine">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">孩子爱听的，不用每次翻</div>
          <h1 className="topbar__title">常讲</h1>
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
                  onOpen={() => openFav(st.id)}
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
                  onOpen={() => openRecent(st.id)}
                />
              );
            })}
          </div>
        ) : (
          <div className="empty">
            讲完一篇，点「讲完了，下一篇」或「讲过了」，这里就会记下来：讲了几次、最近是哪天。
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

/* ---------- 详情 / 连读 ---------- */

interface DetailCtx {
  source: StorySource;
  ref: string;
  plan: StoryPlan;
  /** true 表示没有可用的故事单来源，按同段篇库兜底（裸深链） */
  bare: boolean;
}

function resolveDetail(scope: string, id: string, st: Story): DetailCtx {
  const stageIds = idsOf(storiesOf(st.stage));
  const poolPlan = makePlan(stageIds, 'bare', '', 0);
  const ctx = defaultStoryStore.readCtx(scope);
  if (!ctx || ctx.id !== id) {
    return { source: 'bare', ref: '', plan: poolPlan, bare: true };
  }
  if (ctx.source === 'series') {
    const sr = seriesByKey(ctx.ref);
    const plan = loadPlan(scope, 'series', ctx.ref, ALL_IDS);
    if (plan && plan.ids.indexOf(id) >= 0) return { source: 'series', ref: ctx.ref, plan: plan, bare: false };
    if (sr && sr.ids.indexOf(id) >= 0) {
      return {
        source: 'series',
        ref: ctx.ref,
        plan: makePlan(
          sr.ids.filter(function (x) {
            return ALL_IDS.indexOf(x) >= 0;
          }),
          'series',
          ctx.ref,
          0
        ),
        bare: false,
      };
    }
    return { source: 'bare', ref: '', plan: poolPlan, bare: true };
  }
  if (ctx.source === 'bare') {
    return { source: 'bare', ref: '', plan: poolPlan, bare: true };
  }
  const plan = loadPlan(scope, ctx.source, ctx.ref, ALL_IDS);
  if (plan && plan.ids.indexOf(id) >= 0) {
    return { source: ctx.source, ref: ctx.ref, plan: plan, bare: false };
  }
  return { source: 'bare', ref: '', plan: poolPlan, bare: true };
}

function useMarkAction(scope: string) {
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const scopeStoryIdRef = useRef('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [lastAction, setLastAction] = useState<'primary' | 'rest' | 'mark'>('mark');

  /* 切号 / 换宝宝 / 跨天 / 换分段：立刻清掉上一位的提交状态与提示 */
  useEffect(
    function () {
      setBusy(false);
      setErr('');
      setLastAction('mark');
    },
    [scope]
  );

  async function record(action: 'primary' | 'rest' | 'mark'): Promise<boolean | null> {
    setLastAction(action);
    const captured = scopeRef.current;
    if (busy) return false;
    if (!canRecordFor(getState().previewDate)) return true;
    setBusy(true);
    setErr('');
    const res = await markStoryTold(scopeStoryIdRef.current);
    if (scopeRef.current !== captured) {
      /* 异步返回时身份或宝宝已切换：不更新新上下文 */
      return null;
    }
    setBusy(false);
    if (res.ok) return true;
    if (res.why === 'busy') return false;
    if (res.why === 'blocked') {
      setErr('这次没有记上：当前身份不能写入。可以重试，或点「跳过，不记已讲」继续。');
    } else if (res.why === 'preview') {
      setErr('预览日期下不写记录；可以点「跳过，不记已讲」继续。');
    } else {
      setErr('刚才没记上，原文还在。可以再试一次，或点「跳过，不记已讲」。');
    }
    return false;
  }

  return { busy, err, setErr, lastAction, record, scopeStoryIdRef };
}

const NO_PARAS: string[] = [];

export function StoryDetail({ id, go }: { id: string; go: (path: string) => void }) {
  const { s, pool, scope } = useStoryScope();
  const st = storyById(id);
  /* 朗读钩子必须在任何提前 return 之前调用；找不到这一篇时喂空数组 */
  const reader = useStoryReader(st ? st.paras : NO_PARAS, id);
  const ctx = st ? resolveDetail(scope, id, st) : null;
  const toldMap = storyTold();
  const fav = st ? storyFavs().indexOf(st.id) >= 0 : false;
  const [, setTick] = useState(0);
  const mark = useMarkAction(scope);
  const { busy, err, setErr, record, scopeStoryIdRef } = mark;
  scopeStoryIdRef.current = id;

  /* 进入详情不自动记录；前一篇/下一篇只在用户点击时换，不写记录 */
  if (!st || !ctx) {
    return (
      <div className="page page--story">
        <div className="topbar">
          <div>
            <div className="topbar__eyebrow">故事</div>
            <h1 className="topbar__title">没找到这一篇</h1>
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

  const plan = ctx.plan;
  const idx = plan.ids.indexOf(st.id);
  const prevId = idx > 0 ? plan.ids[idx - 1] : '';
  const nextId = idx >= 0 && idx < plan.ids.length - 1 ? plan.ids[idx + 1] : '';
  const prev = prevId ? storyById(prevId) : null;
  const next = nextId ? storyById(nextId) : null;

  /* 到故事单末尾：今天单预告要追加的首篇；系列组末预告下一组；其余则讲完 */
  let boundary: 'next' | 'append3' | 'nextGroup' | 'none' = next ? 'next' : 'none';
  let appendPreview: Story | null = null;
  let nextGroup: StorySeries | undefined;
  let nextGroupFirst: Story | null = null;
  if (!next && ctx.source === 'today') {
    const add = appendPicks(pool, s.today, toldMap, plan.ids, PER_ROUND);
    if (add.length) {
      boundary = 'append3';
      appendPreview = add[0];
    }
  } else if (!next && ctx.source === 'series') {
    const curSeries = seriesByKey(ctx.ref);
    const ng = curSeries ? nextSeriesOf(curSeries.key) : undefined;
    if (ng && ng.ids.length) {
      const first = storyById(ng.ids[0]);
      if (first) {
        boundary = 'nextGroup';
        nextGroup = ng;
        nextGroupFirst = first;
      }
    }
  }

  const recordable = canRecordFor(s.previewDate);
  const told = toldMap[st.id];
  const toldNow = toldToday(toldMap, st.id, s.today);
  const todayTimes = dayCount(toldMap, st.id, s.today);
  const stagePool = storiesOf(st.stage);
  const stageIdx = stagePool.map(function (x) { return x.id; }).indexOf(st.id);
  const barePrev = stageIdx > 0 ? stagePool[stageIdx - 1] : null;
  const bareNext = stageIdx >= 0 && stageIdx < stagePool.length - 1 ? stagePool[stageIdx + 1] : null;

  function applyPlan(nextPlan: StoryPlan, targetId?: string) {
    let p: StoryPlan = { ...nextPlan };
    if (targetId) {
      p = {
        ...p,
        cur: targetId,
        skipped: p.skipped.filter(function (x) {
          return x !== targetId;
        }),
      };
    }
    savePlan(scope, p);
    if (targetId) saveCtx(scope, targetId, p.source, p.ref);
    setTick(function (n) {
      return n + 1;
    });
    return p;
  }

  function goStory(targetId: string) {
    /* 翻页只是移动阅读位置，不写讲述记录；故事单当前篇跟着移动 */
    const p: StoryPlan = {
      ...plan,
      cur: targetId,
      skipped: plan.skipped.filter(function (x) {
        return x !== targetId;
      }),
    };
    if (!ctx!.bare) savePlan(scope, p);
    saveCtx(scope, targetId, ctx!.source, ctx!.ref);
    go('/story/' + targetId);
  }

  function goBare(targetId: string) {
    saveCtx(scope, targetId, 'bare', '');
    go('/story/' + targetId);
  }

  async function onPrimary() {
    if (busy) return;
    const ok = await record('primary');
    if (ok !== true) return;
    if (boundary === 'next' && next) {
      goStory(next.id);
      return;
    }
    if (boundary === 'append3' && appendPreview) {
      const add = appendPicks(pool, s.today, toldMap, plan.ids, PER_ROUND);
      if (add.length) {
        const np: StoryPlan = { ...plan, ids: plan.ids.concat(idsOf(add)) };
        applyPlan(np, add[0].id);
        go('/story/' + add[0].id);
        return;
      }
      setErr('本段今天已经选完了，可以在故事单里重听或换一个分段。');
      return;
    }
    if (boundary === 'nextGroup' && nextGroup && nextGroupFirst) {
      const np = makePlan(nextGroup.ids, 'series', nextGroup.key, 0);
      applyPlan(np, nextGroupFirst.id);
      go('/story/' + nextGroupFirst.id);
      return;
    }
    /* 已经到末尾且没有下一篇：只记一笔，留在原文 */
    setTick(function (n) {
      return n + 1;
    });
  }

  async function onRest() {
    if (busy) return;
    const ok = await record('rest');
    if (ok !== true) return;
    if (boundary === 'next' && next) {
      applyPlan(plan, next.id);
      go(listPathOf(ctx!.source, st!.stage, ctx!.ref));
      return;
    }
    if (boundary === 'append3' && appendPreview) {
      const add = appendPicks(pool, s.today, toldMap, plan.ids, PER_ROUND);
      if (add.length) {
        const np: StoryPlan = { ...plan, ids: plan.ids.concat(idsOf(add)) };
        applyPlan(np, add[0].id);
      } else {
        applyPlan(plan);
      }
      go(listPathOf(ctx!.source, st!.stage, ctx!.ref));
      return;
    }
    if (boundary === 'nextGroup' && nextGroup && nextGroupFirst) {
      const np = makePlan(nextGroup.ids, 'series', nextGroup.key, 0);
      savePlan(scope, np);
      saveCtx(scope, nextGroupFirst.id, 'series', nextGroup.key);
      go('/story/all?stage=' + st!.stage);
      return;
    }
    applyPlan(plan);
    go(listPathOf(ctx!.source, st!.stage, ctx!.ref));
  }

  function onSkip() {
    if (busy) return;
    setErr('');
    const skipped = plan.skipped.indexOf(st!.id) >= 0 ? plan.skipped : plan.skipped.concat([st!.id]);
    if (boundary === 'next' && next) {
      const np: StoryPlan = { ...plan, skipped: skipped };
      applyPlan(np, next.id);
      go('/story/' + next.id);
      return;
    }
    if (boundary === 'append3' && appendPreview) {
      const add = appendPicks(pool, s.today, toldMap, plan.ids, PER_ROUND);
      if (add.length) {
        const np: StoryPlan = { ...plan, ids: plan.ids.concat(idsOf(add)), skipped: skipped };
        applyPlan(np, add[0].id);
        go('/story/' + add[0].id);
        return;
      }
      applyPlan({ ...plan, skipped: skipped });
      go(listPathOf(ctx!.source, st!.stage, ctx!.ref));
      return;
    }
    if (boundary === 'nextGroup' && nextGroup && nextGroupFirst) {
      const np: StoryPlan = { ...makePlan(nextGroup.ids, 'series', nextGroup.key, 0), cur: nextGroupFirst.id };
      savePlan(scope, np);
      saveCtx(scope, nextGroupFirst.id, 'series', nextGroup.key);
      go('/story/' + nextGroupFirst.id);
      return;
    }
    applyPlan({ ...plan, skipped: skipped });
    go(listPathOf(ctx!.source, st!.stage, ctx!.ref));
  }

  async function onMarkOnly() {
    if (busy) return;
    const ok = await record('mark');
    if (ok === true) setTick(function (n) { return n + 1; });
  }

  function onRetry() {
    if (mark.lastAction === 'rest') void onRest();
    else if (mark.lastAction === 'primary') void onPrimary();
    else void onMarkOnly();
  }

  /* 顶部上下文：直接看见当前篇和接下来读什么（桌面不用滚到底） */
  let ctxLabel = '';
  let upcomingLabel = '';
  if (ctx.bare) {
    ctxLabel = stageName(st.stage) + ' · 第 ' + (stageIdx + 1) + '/' + stagePool.length + ' 篇';
    upcomingLabel = bareNext ? '接下来《' + bareNext.title + '》' : '已是本段最后一篇';
  } else if (ctx.source === 'today') {
    ctxLabel = '今日故事单 · 第 ' + (idx + 1) + '/' + plan.ids.length + ' 篇';
  } else if (ctx.source === 'series') {
    const sr = seriesByKey(ctx.ref);
    ctxLabel = (sr ? '系列 · ' + sr.title + ' · ' : '系列 · ') + '第 ' + (idx + 1) + '/' + plan.ids.length + ' 篇';
  } else if (ctx.source === 'all') {
    ctxLabel = '全部故事 · ' + stageName(st.stage) + ' · 第 ' + (idx + 1) + '/' + plan.ids.length + ' 篇';
  } else if (ctx.source === 'fav') {
    ctxLabel = '收藏的故事 · 第 ' + (idx + 1) + '/' + plan.ids.length + ' 篇';
  } else {
    ctxLabel = '最近讲过 · 第 ' + (idx + 1) + '/' + plan.ids.length + ' 篇';
  }
  if (next) upcomingLabel = '接下来《' + next.title + '》';
  else if (appendPreview) upcomingLabel = '接下来《' + appendPreview.title + '》';
  else if (nextGroup && nextGroupFirst) upcomingLabel = '下一组《' + nextGroupFirst.title + '》';
  else upcomingLabel = '这一单到这里就讲完了';

  const primaryLabel = recordable
    ? boundary === 'next'
      ? '讲完了，下一篇'
      : boundary === 'append3'
        ? '讲完了，再接三篇'
        : boundary === 'nextGroup'
          ? '讲完了，接着下一组'
          : '讲完了'
    : boundary === 'next'
      ? '下一篇'
      : boundary === 'append3'
        ? '再接三篇'
        : boundary === 'nextGroup'
          ? '接着下一组'
          : '';

  const nextPreviewTitle =
    boundary === 'next' && next
      ? next.title
      : boundary === 'append3' && appendPreview
        ? appendPreview.title
        : boundary === 'nextGroup' && nextGroupFirst
          ? nextGroupFirst.title
          : '';

  return (
    <div
      className="page page--story page--story-detail"
      data-story-source={ctx.source}
      data-story-id={st.id}
      data-story-next={nextPreviewTitle}
    >
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">
            {stageName(st.stage)} · {stageRange(st.stage)}
          </div>
          <h1 className="topbar__title">{st.title}</h1>
        </div>
        <div className="topbar__actions">
          <button
            className="iconbtn"
            type="button"
            aria-label="回故事列表"
            onClick={() => go(listPathOf(ctx.source, st.stage, ctx.ref))}
          >
            <Icon name="book" size={19} />
          </button>
        </div>
      </div>

      <div className="st-ctx" data-story-ctx="1">
        <span className="st-ctx__where">{ctxLabel}</span>
        <span className="st-ctx__next">{upcomingLabel}</span>
      </div>

      <div className="st-meta">
        <span className="st-meta__item">
          <Icon name="clock" size={14} /> 约 {readingMinutes(st.paras)} 分钟
        </span>
        <span className="st-meta__item">{charCount(st.paras)} 字</span>
        <span className="st-meta__item">{st.paras.length} 段</span>
        <span
          className={'st-meta__item st-meta__origin' + (originOf(st.from) === '改编' ? ' st-meta__origin--adapt' : '')}
          data-story-origin={originOf(st.from)}
        >
          {originOf(st.from)}
        </span>
        {told ? (
          <span className="st-meta__item">
            <Icon name="check" size={14} /> 讲过 {told.n} 次 · {fmtCN(told.last, false)}
          </span>
        ) : null}
        {todayTimes > 0 ? <span className="st-meta__item">今天 {todayTimes} 次</span> : null}
      </div>

      {/* 念法放在正文之前：讲的人一眼看到要做什么（指哪、在哪停），
          等念到一半再往上翻，那一页早就划走了。 */}
      {st.tip ? (
        <div className="st-tip">
          <span className="st-tip__cap">怎么念</span>
          <span className="st-tip__text">{st.tip}</span>
        </div>
      ) : null}

      {/* 胎教方向：只有胎教两段（P0 / P1）有，一句写这一篇在练什么。
          放在念法条下面，同属「念之前先看一眼」的提示层。 */}
      {st.direction ? (
        <div className="st-dir" data-story-direction="1">
          <span className="st-dir__cap">胎教方向</span>
          <span className="st-dir__text">{st.direction}</span>
        </div>
      ) : null}

      <StoryReadBar
        reader={reader}
        safety={st.stage === 'P0' || st.stage === 'P1'}
        onVoice={() => {
          reader.stop();
          go('/story/voice');
        }}
      />

      <div className="st-read">
        {st.paras.map(function (p, i) {
          return (
            <p
              className={'st-read__p' + (reader.active && reader.current === i ? ' st-read__p--on' : '')}
              key={st.id + '-' + i}
            >
              {p}
            </p>
          );
        })}
      </div>

      {/* 妈妈想对你说：胎教两段每篇末尾补的一句，直接对着肚子里的宝宝说。
          放在正文之后、结束区之前 —— 念完正文，正好接上这一句。 */}
      {st.toBaby ? (
        <div className="st-tobaby" data-story-tobaby="1">
          <div className="st-tobaby__title">
            <Icon name="heart" size={15} /> 妈妈想对你说
          </div>
          <div className="st-tobaby__text">{st.toBaby}</div>
        </div>
      ) : null}

      {/* 正文末尾：先告诉接下来讲哪篇，再给一次就能接上的主按钮 */}
      <div className={'st-end' + (boundary === 'none' ? ' st-end--done' : '')} data-story-end="1">
        {nextPreviewTitle ? (
          <div className="st-end__next" data-story-next-preview="1">
            <span className="st-end__cap">
              {boundary === 'next'
                ? '下一篇'
                : boundary === 'append3'
                  ? '接下来 · 再接三篇'
                  : '下一组' + (nextGroup ? ' · ' + nextGroup.title : '')}
            </span>
            <span className="st-end__name">《{nextPreviewTitle}》</span>
          </div>
        ) : (
          <div className="st-end__next st-end__next--none" data-story-next-preview="1">
            <span className="st-end__cap">接下来</span>
            <span className="st-end__name">
              {ctx.source === 'today' ? '本段今天已经选完了' : '这一单到这里就讲完了'}
            </span>
          </div>
        )}
        {primaryLabel ? (
          <button
            className="st-next-main"
            type="button"
            data-story-primary="1"
            disabled={busy}
            onClick={() => void onPrimary()}
          >
            <span>{busy ? '正在记…' : primaryLabel}</span>
            <Icon name="chevron" size={16} />
          </button>
        ) : null}
        <div className="st-end__sub">
          <button
            className="st-rest"
            type="button"
            data-story-rest="1"
            disabled={busy}
            onClick={() => void onRest()}
          >
            {recordable ? '讲完，先歇一会儿' : '先歇一会儿'}
          </button>
          <button className="st-skip" type="button" data-story-skip="1" disabled={busy} onClick={onSkip}>
            跳过，不记已讲
          </button>
        </div>
        {err ? (
          <div className="st-err" role="alert" data-story-err="1">
            <span>{err}</span>
            <button className="st-err__retry" type="button" onClick={onRetry}>
              再试一次
            </button>
          </div>
        ) : null}
        {!recordable ? (
          <div className="st-ro" data-story-ro="1">
            <Icon name="info" size={14} />
            <span>{readOnlyText(s.previewDate)}</span>
          </div>
        ) : null}
      </div>

      {/* 两个动作放在正文之后：读完才是点「讲过了」的时机。
          放在页首会变成「还没讲就先记账」，也挤掉了念法条的位置。 */}
      <div className="st-acts">
        {recordable ? (
          <button
            className={'st-act' + (toldNow ? ' st-act--done' : '')}
            type="button"
            disabled={busy}
            onClick={() => void onMarkOnly()}
          >
            <Icon name="check" size={15} />
            {toldNow ? '再记一次' : '讲过了'}
          </button>
        ) : (
          <button className="st-act st-act--off" type="button" disabled>
            <Icon name="check" size={15} />
            {s.previewDate ? '预览不记录' : '只读不记录'}
          </button>
        )}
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
        {ctx.bare ? (
          barePrev ? (
            <button className="st-nav__btn st-nav__btn--prev" type="button" onClick={() => goBare(barePrev.id)}>
              <Icon name="chevron" size={15} />
              <span className="st-nav__body">
                <span className="st-nav__cap">上一篇</span>
                <span className="st-nav__name">{barePrev.title}</span>
              </span>
            </button>
          ) : (
            <span className="st-nav__btn st-nav__btn--off" aria-hidden="true" />
          )
        ) : prev ? (
          <button className="st-nav__btn st-nav__btn--prev" type="button" onClick={() => goStory(prev.id)}>
            <Icon name="chevron" size={15} />
            <span className="st-nav__body">
              <span className="st-nav__cap">上一篇</span>
              <span className="st-nav__name">{prev.title}</span>
            </span>
          </button>
        ) : (
          <span className="st-nav__btn st-nav__btn--off" aria-hidden="true" />
        )}
        {ctx.bare ? (
          bareNext ? (
            <button className="st-nav__btn st-nav__btn--next" type="button" onClick={() => goBare(bareNext.id)}>
              <span className="st-nav__body">
                <span className="st-nav__cap">下一篇</span>
                <span className="st-nav__name">{bareNext.title}</span>
              </span>
              <Icon name="chevron" size={15} />
            </button>
          ) : (
            <span className="st-nav__btn st-nav__btn--off" aria-hidden="true" />
          )
        ) : next ? (
          <button className="st-nav__btn st-nav__btn--next" type="button" onClick={() => goStory(next.id)}>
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
          {originOf(st.from)} · 出处：{st.from}。这些故事用于陪伴与语言启蒙，不涉及任何医疗判断；孩子若在听的过程中明显抗拒，停下比讲完重要。
        </span>
      </div>

      <Disclaimer />
    </div>
  );
}
