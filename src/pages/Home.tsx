import { useEffect, useState } from 'react';
import {
  addEvent,
  appointmentsOf,
  belongsToActiveBaby,
  birthOf,
  doneNodeIds,
  feesOf,
  recentFirstFor,
  recentIdsFor,
  useApp,
} from '../data/store';
import { applyRecent, recentHomeKeys } from '../lib/layout/recent';
import { BabyWeekBox, BabyWeekSheet, PregnancyHero } from './HomeBaby';
import { getToken } from '../data/auth';
import { daysSince, fetchNews, type NewsItem } from '../data/news';
import { gestationOf, nextOf, roadmapOf } from '../lib/derive';
import { fmtDot, hhmmOf, relDays, ymdOf } from '../lib/date';
import { stateLabel } from '../lib/schedule';
import { Disclaimer, EvidenceBadge, SectionHead, Sheet, SourceChip, todayLabel } from '../ui/components';
import { Icon } from '../ui/icons';
import { PreviewChip } from '../ui/preview';
import { AllEntriesSheet } from '../ui/layout-sheet';
import { useLayout } from '../ui/layout-hook';
import { arrangeByGroup } from '../lib/layout/core';
import { KNOWLEDGE } from '../knowledge/items';
import { flagsOf } from '../lib/redflags';
import { STAGE_SPANS, ageLabel, pickStage } from '../lib/growth/core';
import { stageOf } from '../lib/growth/stages';
import {
  CHECKUP_FROM,
  CHECKUP_TO,
  checkupHint,
  homePhaseOfProfile,
  monthProgress,
  puerperiumProgress,
  type HomePhase,
} from '../lib/home/phase';
import { QUICK_SETS } from '../lib/quick-record/core';
import { fmtMoney, summarize } from '../lib/fee';
import { QuickBar, QuickResume, useQuickRecord } from '../ui/quick-record';
import { VoiceRecordButton } from '../ui/voice-record';
import { BabyHeroArt } from '../ui/baby-photo';
import { eventTitle } from '../lib/eventTitle';
import type { Ev } from '../data/db';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

/** 记录项图标：按事件类型给一个可扫读的左图标，不靠猜。 */
function iconOfType(type: string): string {
  if (type === 'fetal_movement') return 'heart';
  if (type === 'contraction') return 'timer';
  if (type === 'nb_sleep') return 'moon';
  if (type === 'nb_feed' || type === 'nb_pump') return 'baby';
  if (type === 'nb_diaper') return 'drop';
  if (type === 'metric' || type === 'nb_weight' || type === 'birth_vital') return type === 'birth_vital' ? 'activity' : 'scale';
  if (type === 'birth_lochia') return 'drop';
  if (type === 'birth_mood') return 'heart';
  if (type === 'medication') return 'pill';
  if (type === 'todo') return 'check';
  if (type === 'check_appt') return 'calendarCheck';
  if (type === 'check_fee') return 'wallet';
  if (type === 'node_done') return 'calendarCheck';
  return 'file';
}

/** 首页的资讯摘要：只取最近 30 天里热度最高的 3 条。
 *  拉取失败或还没推送过就整块不渲染 —— 首页不该因为外部源挂了多出一张空卡片。 */
function HomeNews({ go }: { go: (path: string) => void }) {
  const s = useApp();
  const [items, setItems] = useState<NewsItem[]>([]);
  const [total, setTotal] = useState(0);

  useEffect(
    function () {
      let alive = true;
      fetchNews(getToken()).then(function (r) {
        if (!alive) return;
        const all = (r.payload.items || []).filter(function (it) {
          const d = daysSince(it.publishedAt, s.today);
          return d >= 0 && d <= 30;
        });
        setTotal(all.length);
        setItems(all.slice(0, 3));
      });
      return function () {
        alive = false;
      };
      // s.today 变了说明跨天了，重拉一次才有意义
    },
    [s.today]
  );

  if (!items.length) return null;

  return (
    <div className="section">
      <SectionHead title="母婴资讯" sub={'近 30 天 · ' + total + ' 条'} action="全部" onAction={() => go('/news')} />
      <div className="card home-news__list">
        {items.map(function (it) {
          return (
            <a key={it.id} className="home-news__row" href={it.url} target="_blank" rel="noopener noreferrer">
              <span className="home-news__t">{it.title}</span>
              <span className="home-news__m">
                {it.sourceName} · {it.publishedAt.slice(5).replace('-', '/')}
              </span>
            </a>
          );
        })}
      </div>
    </div>
  );
}

/** 产褥期首屏：产后天数 + 42 天进度条 + 一个主行动。 */
function PostpartumHero({ ph, go }: { ph: HomePhase; go: (p: string) => void }) {
  const pct = Math.max(0, Math.min(100, Math.round(puerperiumProgress(ph) * 100)));
  return (
    <div className="hero-wrap" data-hero-kind="postpartum">
      <section className="hero hero--compact hero--warm" aria-label="阶段概览">
        <BabyHeroArt />
        <div className="hero__copy">
          <span className="hero__label">
            <i className="hero__dot" />
            产褥期{ph.demo ? ' · 预演' : ''}
          </span>
          <div className="hero__big">
            <strong>{ph.postDay}</strong>
            <span className="hero__big-u">天</span>
            <span className="hero__big-s">产后第 {ph.week} 周</span>
          </div>
          <div className="hero__sub">
            分娩 <strong>{fmtDot(ph.bornAt)}</strong> · {ph.toEnd > 0 ? '还剩 ' + ph.toEnd + ' 天' : '今天结束'}
          </div>
          <div className="progress" data-puerperium-progress={pct} aria-label={'产褥期进度 ' + pct + '%'}>
            <span className="track">
              <i style={{ width: pct + '%' }} />
            </span>
            <span className="progress__val">{pct}%</span>
          </div>
        </div>
        <button className="hero__more" type="button" data-hero-cta="postpartum" onClick={() => go('/birth')}>
          <span className="hero__more-k">记今天的恢复情况</span>
          <span className="hero__more-facts">恶露 · 伤口 · 体温</span>
          <Icon name="chevron" size={16} />
        </button>
        <span className="weeknote">异常信号（大出血、发热 ≥38℃、剧烈头痛）请直接就医。</span>
      </section>
    </div>
  );
}

/** 婴儿期首屏：月龄 + 本月进度条 + 一个主行动。 */
function InfantHero({ ph, stage, go }: { ph: HomePhase; stage: string; go: (p: string) => void }) {
  const pct = Math.max(0, Math.min(100, Math.round(monthProgress(ph) * 100)));
  return (
    <div className="hero-wrap" data-hero-kind="infant">
      <section className="hero hero--compact hero--warm" aria-label="阶段概览">
        <BabyHeroArt />
        <div className="hero__copy">
          <span className="hero__label">
            <i className="hero__dot" />
            婴儿期{ph.demo ? ' · 预演' : ''}
          </span>
          <div className="hero__big">
            <strong>{ph.age.months}</strong>
            <span className="hero__big-u">月</span>
            {ph.age.days > 0 ? <span className="hero__big-s">{ph.age.days} 天</span> : null}
            {stage ? <span className="hero__pill">{stage}</span> : null}
          </div>
          <div className="hero__sub">
            出生 <strong>{fmtDot(ph.bornAt)}</strong> · 共 {ph.age.totalDays} 天
          </div>
          <div className="progress" data-month-progress={pct} aria-label={'本月进度 ' + pct + '%'}>
            <span className="track">
              <i style={{ width: pct + '%' }} />
            </span>
            <span className="progress__val">{pct}%</span>
          </div>
        </div>
        <button className="hero__more" type="button" data-hero-cta="infant" onClick={() => go('/growth')}>
          <span className="hero__more-k">看本阶段该做什么</span>
          <span className="hero__more-facts">{ageLabel(ph.age)}</span>
          <Icon name="chevron" size={16} />
        </button>
        <span className="weeknote">发育有个体差异；出现预警信号请及时儿保就诊。</span>
      </section>
    </div>
  );
}

export function Home({ go }: { go: (path: string) => void }) {
  const s = useApp();
  const q = useQuickRecord();
  const g = gestationOf(s.profile, s.today);
  const nodes = roadmapOf(s.profile, s.today, doneNodeIds());
  const next = nextOf(nodes);
  const appts = appointmentsOf();
  const appt = next ? appts[next.id] : null;

  const todos = s.events
    .filter(function (e) {
      return e.type === 'todo' && !e.deletedAt && belongsToActiveBaby(e);
    })
    .slice()
    .sort(function (a, b) {
      return String(a.at || '') < String(b.at || '') ? -1 : String(a.at || '') > String(b.at || '') ? 1 : 0;
    });

  /* 今日已记：始终按「真实今天」统计，不跟预览日期走。
     预览日期只用来预演阶段与安排；快捷记录写的是真实时刻（nowISO / s.realToday），
     这里若跟着预览日期过滤，拨过预览后保存会看不到刚记的那条，等于把预览日期
     当成了记录日期。预览日期下当天历史仍可在时间轴里按日期回看。 */
  const todayEvents = s.events
    .filter(function (e) {
      return !e.deletedAt && belongsToActiveBaby(e) && ymdOf(e.at) === s.realToday;
    })
    .slice()
    .sort(function (a, b) {
      return String(a.at || '') < String(b.at || '') ? 1 : String(a.at || '') > String(b.at || '') ? -1 : 0;
    });
  const todayCount = todayEvents.length;

  const myth = KNOWLEDGE.filter(function (k) {
    return k.kind === 'myth';
  })[0];
  const reds = flagsOf('pregnancy').slice(0, 3);
  const nbB = birthOf(s.profile);
  const bornReal = (nbB && nbB.bornAt) || (s.profile.birth && s.profile.birth.at) || '';
  const hasBorn = /^\d{4}-\d{2}-\d{2}/.test(bornReal);
  const eddHome = !hasBorn && /^\d{4}-\d{2}-\d{2}/.test(s.profile.lmp || '') ? gestationOf(s.profile, s.realToday).edd : '';
  const gDemo = Boolean(eddHome && s.previewDate && s.today && eddHome <= s.today);
  const bornAt = hasBorn ? bornReal : gDemo ? eddHome : '';
  const gp = /^\d{4}-\d{2}-\d{2}/.test(bornAt) ? pickStage(bornAt, s.today) : null;
  const gStage = gp && gp.kind === 'stage' && gp.stage ? stageOf(gp.stage) : null;
  const gSpan = gp && gp.kind === 'stage' && gp.stage
    ? STAGE_SPANS.filter(function (x) { return x.key === gp.stage; })[0] || null
    : null;
  const gSub = !/^\d{4}-\d{2}-\d{2}/.test(bornAt)
    ? '登记后按月龄'
    : gDemo
      ? '预演 · 按预产期'
      : gStage
        ? '按月龄看'
        : gp && gp.kind === 'newborn'
          ? '先走新生儿'
          : '阶段 · 辅食 · 疫苗';

  /* 阶段判定只走统一入口：与侧栏常用工具、快捷记录、时间轴同口径。 */
  const ph = homePhaseOfProfile(s.profile, s.today, s.realToday, s.previewDate);

  /* 入口网格：按当前角色/显隐配置过滤排序（默认全部可见、阶段只调整先后）。 */
  const layout = useLayout();
  const [allOpen, setAllOpen] = useState(false);
  const [weekOpen, setWeekOpen] = useState(false);
  const [todoOpen, setTodoOpen] = useState(false);
  const [todoTitle, setTodoTitle] = useState('');
  const [todoDate, setTodoDate] = useState(s.today);
  const [todoBusy, setTodoBusy] = useState(false);
  const [todoErr, setTodoErr] = useState('');
  const allEntries = [
    {
      key: 'birth',
      title: '分娩与产褥',
      icon: 'heart',
      path: '/birth',
      sub: ph.kind === 'pregnancy' ? '入院信号 · 记录' : '恶露 · 伤口 · 体温',
    },
    { key: 'birth-nanny', title: '请月嫂', icon: 'user', path: '/birth/nanny', sub: '12 道面试题 · 红旗' },
    { key: 'birth-checkup', title: '42 天复查', icon: 'calendarCheck', path: '/birth/checkup', sub: '妈妈 12 · 宝宝 11' },
    { key: 'nb', title: '新生儿喂养', icon: 'baby', path: '/nb', sub: '喂养 · 黄疸 · 尿便' },
    { key: 'growth', title: '婴儿成长', icon: 'activity', path: '/growth', sub: gSub },
    { key: 'meal', title: '月子餐', icon: 'clock', path: '/meal', sub: '42 天六餐 · 采购' },
    { key: 'pick', title: '选品清单', icon: 'file', path: '/pick', sub: '必需项 · 安全标准 · 别买' },
    { key: 'name', title: '八字取名', icon: 'moon', path: '/name', sub: '四柱排盘 · 取字' },
    { key: 'coop', title: '双亲协作', icon: 'users', path: '/coop', sub: s.user ? '已登录 · 共用记录' : '邀请码 · 仅本机' },
    {
      key: 'story',
      title: '睡前故事',
      icon: 'book',
      path: '/story',
      sub: '胎教到 6 岁 · 今天讲故事 · 另有长篇',
      wide: true,
      badge: '每天换',
    },
  ];
  const arrangedHome = layout.arrangeHome(allEntries);
  const baseEntries = layout.groupsCustom ? arrangeByGroup(arrangedHome, layout.groupOrder) : arrangedHome;
  const entries = applyRecent(baseEntries, recentHomeKeys(recentIdsFor(s)), recentFirstFor(s));
  const hiddenEntries = allEntries.length - entries.length;

  function recordPath(kind: HomePhase['kind']): string {
    return kind === 'pregnancy' ? '/log' : kind === 'postpartum' ? '/birth/log' : '/nb';
  }

  function nextHint(): string {
    if (!next) return '按孕周保持记录即可';
    const win = '检查窗口 ' + fmtDot(next.start) + '–' + fmtDot(next.end);
    if (appt) return '已预约 ' + fmtDot(appt.date) + ' ' + appt.time + (appt.place ? ' · ' + appt.place : '');
    if (next.state === 'active') return '进行中 · ' + win;
    if (next.state === 'overdue') return '已逾期 · ' + win + ' · 尽快补检';
    return stateLabel(next.state) + ' · ' + win + ' · ' + relDays(next.start, s.today);
  }

  function checkupText(): string {
    if (ph.checkup === 'before') return '产后第 ' + CHECKUP_FROM + ' 天起 · 还有 ' + (CHECKUP_FROM - ph.postDay) + ' 天';
    if (ph.checkup === 'due') return '产后 ' + CHECKUP_FROM + '–' + CHECKUP_TO + ' 天窗口 · 现在可安排';
    return '已过窗口 · 尽快补上';
  }

  async function saveTodo() {
    if (todoBusy || !todoTitle.trim()) return;
    setTodoBusy(true);
    setTodoErr('');
    try {
      const ev = await addEvent('todo', { title: todoTitle.trim() }, todoDate || s.today);
      if (!ev.id) {
        setTodoErr('当前账号是只读成员或尚未登录，待办没有保存。');
        return;
      }
      setTodoTitle('');
      setTodoOpen(false);
    } catch (e) {
      void e;
      setTodoErr('保存没有成功，内容还在，请再试一次。');
    } finally {
      setTodoBusy(false);
    }
  }

  const firstQuick = QUICK_SETS[ph.kind][0];
  const feeSum = summarize(feesOf());

  return (
    <div className="page page--home">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">{todayLabel(s.today)}</div>
          <h1 className="topbar__title">
            {greeting()}，{s.user && s.user.displayName ? s.user.displayName : '准妈妈'}
          </h1>
        </div>
        <div className="topbar__actions">
          <PreviewChip />
          <button className="iconbtn" type="button" aria-label="提醒" onClick={() => go('/timeline')}>
            <Icon name="bell" size={20} />
          </button>
        </div>
      </div>

      <div className="home-grid">
        <div className="home-hero">
          {ph.kind === 'postpartum' ? (
            <PostpartumHero ph={ph} go={go} />
          ) : ph.kind === 'infant' ? (
            <InfantHero ph={ph} stage={gSpan ? gSpan.span : ''} go={go} />
          ) : (
            <PregnancyHero
              weeks={g.weeks}
              dayInWeek={g.dayInWeek}
              trimester={g.trimester}
              monthLabel={g.monthLabel}
              edd={g.edd}
              remaining={g.remaining}
              progress={g.progress}
              onOpenWeek={() => setWeekOpen(true)}
            />
          )}
        </div>

        <section className="home-quick" aria-label="快捷记录" data-home-quick="1">
          <div className="home-box__head">
            <h2>快捷记录</h2>
            <div className="home-box__links">
              <button
                className="box-link box-link--fee"
                type="button"
                data-fee-entry="1"
                aria-label="花费记账：汇总所有花费并记一笔"
                onClick={() => go('/fee')}
              >
                <Icon name="wallet" size={14} />
                {feeSum.count ? '花费 ' + fmtMoney(feeSum.total) : '花费记账'}
              </button>
              <button className="box-link" type="button" data-quick-all="1" onClick={() => go(recordPath(ph.kind))}>
                全部记录项
                <Icon name="chevron" size={14} />
              </button>
            </div>
          </div>
          <QuickBar />
          <QuickResume />
          <VoiceRecordButton />
        </section>

        <section className="box home-agenda" aria-label="下一步" data-home-agenda="1">
          <div className="home-box__head">
            <h2>下一步</h2>
            <button className="box-link" type="button" onClick={() => go(ph.kind === 'infant' ? '/growth' : ph.kind === 'postpartum' ? '/birth/checkup' : '/log')}>
              全部安排
              <Icon name="chevron" size={14} />
            </button>
          </div>

          {ph.kind === 'pregnancy' ? (
            <button className="next-card" type="button" data-next-card="pregnancy" onClick={() => go('/log')}>
              <span className={'next-card__date' + (appt ? ' next-card__date--on' : '')}>
                {appt ? (
                  <>
                    <b>{appt.date.slice(8, 10)}</b>
                    <small>{Number(appt.date.slice(5, 7))} 月</small>
                  </>
                ) : (
                  <Icon name="calendarCheck" size={20} />
                )}
              </span>
              <span className="next-card__body">
                <b>{next ? next.name : '产检节点已全部完成'}</b>
                <small>{nextHint()}</small>
              </span>
              <Icon name="chevron" size={16} />
            </button>
          ) : ph.kind === 'postpartum' ? (
            <button className="next-card" type="button" data-next-card="postpartum" onClick={() => go('/birth/checkup')}>
              <span className="next-card__date">
                <Icon name="calendar" size={20} />
              </span>
              <span className="next-card__body">
                <b>42 天复查：妈妈 12 项 · 宝宝 11 项</b>
                <small>{checkupText()}</small>
              </span>
              <Icon name="chevron" size={16} />
            </button>
          ) : (
            <button className="next-card" type="button" data-next-card="infant" onClick={() => go('/growth')}>
              <span className="next-card__date">
                <Icon name="activity" size={20} />
              </span>
              <span className="next-card__body">
                <b>本阶段任务：发育与喂养</b>
                <small>
                  {gSpan ? gSpan.span + ' · ' : ''}
                  {ageLabel(ph.age)}
                </small>
              </span>
              <Icon name="chevron" size={16} />
            </button>
          )}

          <div className="home-todo">
            <div className="home-todo__k">今日待办</div>
            {todos.length ? (
              todos.slice(0, 3).map(function (t) {
                return (
                  <button className="todo-row" key={t.id} type="button" onClick={() => go('/timeline')}>
                    <span className="todo-row__box" aria-hidden="true" />
                    <span className="todo-row__text">{String((t.payload && t.payload.title) || '待办')}</span>
                    <small>{relDays(ymdOf(t.at), s.today)}</small>
                  </button>
                );
              })
            ) : (
              <div className="home-todo__empty">暂无待办，去「记录」里添加。</div>
            )}
            <button className="todo-add" type="button" data-home-todo-add="1" onClick={() => setTodoOpen(true)}>
              <Icon name="plus" size={16} /> 添加待办
            </button>
          </div>
        </section>

        <section className="box home-today" aria-label="今天已记" data-home-today="1">
          <div className="home-box__head">
            <h2>
              今天已记 <span className="home-today__total" data-today-count={todayCount}>{todayCount} 条</span>
            </h2>
            <button className="box-link" type="button" data-today-all="1" onClick={() => go('/timeline')}>
              查看全部
              <Icon name="chevron" size={14} />
            </button>
          </div>
          {todayCount > 0 ? (
            <div className="today-list">
              {todayEvents.slice(0, 3).map(function (e: Ev, i: number) {
                return (
                  <button
                    className={'today-row' + (i === 2 ? ' today-row--third' : '')}
                    key={e.id}
                    type="button"
                    data-today-row={i + 1}
                    onClick={() => go('/timeline')}
                  >
                    <span className="today-row__ico">
                      <Icon name={iconOfType(e.type)} size={18} />
                    </span>
                    <span className="today-row__body">
                      <b>{eventTitle(e)}</b>
                      <small>{e.source === 'seed' ? '演示数据' : '本人录入'}</small>
                    </span>
                    <time>{hhmmOf(e.at) || '全天'}</time>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="today-empty" data-today-empty="1">
              <span>今天还没有记录。</span>
              <button className="box-link" type="button" data-today-first="1" onClick={() => q.open(firstQuick)}>
                记第一条
                <Icon name="chevron" size={14} />
              </button>
            </div>
          )}
        </section>

        <div className="home-week-slot">
          {ph.kind === 'pregnancy' ? (
            <BabyWeekBox weeks={g.weeks} onOpen={() => setWeekOpen(true)} />
          ) : ph.kind === 'postpartum' ? (
            <section className="box home-week" data-home-week="1">
              <div className="home-box__head">
                <h2>本周恢复</h2>
                <button className="box-link" type="button" onClick={() => go('/birth/log')}>
                  记录恢复
                  <Icon name="chevron" size={14} />
                </button>
              </div>
              <p>
                产后第 <strong>{ph.postDay}</strong> 天 · 第 {ph.week} 周
              </p>
              <p className="small muted">{checkupHint(ph)}</p>
              <div className="footnote">恶露量突然增多、发热 ≥38℃、剧烈头痛或伤口红肿渗液，请立即就医。</div>
            </section>
          ) : (
            <section className="box home-week" data-home-week="1">
              <div className="home-box__head">
                <h2>本周成长</h2>
                <button className="box-link" type="button" onClick={() => go('/growth')}>
                  本阶段
                  <Icon name="chevron" size={14} />
                </button>
              </div>
              <p>
                {gSpan ? gSpan.span + ' · ' : ''}
                {ageLabel(ph.age)}
              </p>
              <p className="small muted">用体重、睡眠和喂养记录，回看宝宝最近的变化。</p>
              <button className="btn btn--soft btn--block mt2" type="button" onClick={() => go('/growth/chart')}>
                看生长趋势
              </button>
            </section>
          )}
        </div>
      </div>

      <div className="home-extra">
        <div className="section">
          <SectionHead title="更多功能" sub="按当前阶段可进" />
          <div className="entries">
            {entries.map(function (e) {
              return (
                <button
                  key={e.key}
                  className={'entry' + (e.wide ? ' entry--wide' : '')}
                  type="button"
                  data-entry={e.key}
                  onClick={() => go(e.path)}
                >
                  <span className="entry__head">
                    <span className="entry__icon">
                      <Icon name={e.icon} size={18} />
                    </span>
                    <span className="entry__title">{e.title}</span>
                    {e.badge ? <span className="entry__badge">{e.badge}</span> : null}
                  </span>
                  <span className="entry__sub">{e.sub}</span>
                </button>
              );
            })}
          </div>
          <button
            className={'btn btn--block mt2' + (hiddenEntries > 0 ? '' : ' btn--ghost')}
            type="button"
            data-all-entries="1"
            onClick={() => setAllOpen(true)}
          >
            {hiddenEntries > 0 ? '全部功能（还有 ' + hiddenEntries + ' 个入口已收起）' : '全部功能'}
          </button>
        </div>

        <div className="section">
          <SectionHead title="每日一眼" sub="反误区 · 点击看依据" action="知识库" onAction={() => go('/knowledge')} />
          {myth ? (
            <div className="card">
              <div className="kcard__top">
                <div className="kcard__title">{myth.title}</div>
                <EvidenceBadge evidence={myth.evidence} />
              </div>
              <div className="myth mt3">
                <div className="myth__tag">流传说法</div>
                <div className="myth__wrong">{myth.claim}</div>
                <div className="myth__right">{myth.correct}</div>
              </div>
              <div className="kcard__foot">
                <SourceChip sourceId={myth.sourceId} locator={myth.sourceLocator} reviewedAt={myth.reviewedAt} />
              </div>
            </div>
          ) : null}
        </div>

        <HomeNews go={go} />

        <div className="section">
          <SectionHead title="出现这些情况，别等" action="红线速查" onAction={() => go('/redflags')} />
          <div className="redcard">
            <div className="redcard__head">
              <Icon name="alert" />
              立即就医信号
            </div>
            <div className="redcard__list">
              {reds.map(function (r, i) {
                return (
                  <div className="redcard__item" key={r.id}>
                    <span className="redcard__idx">{i + 1}</span>
                    <span>{r.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <Disclaimer />

      <BabyWeekSheet
        open={weekOpen}
        onClose={() => setWeekOpen(false)}
        weeks={g.weeks}
        dayInWeek={g.dayInWeek}
        today={s.today}
      />
      <AllEntriesSheet open={allOpen} onClose={() => setAllOpen(false)} go={go} />
      <Sheet open={todoOpen} title="添加待办" onClose={() => setTodoOpen(false)}>
        <div className="stack">
          <div className="field">
            <label className="field__label" htmlFor="home-todo-title">
              要做什么
            </label>
            <input
              id="home-todo-title"
              className="input"
              value={todoTitle}
              onChange={(e) => setTodoTitle(e.target.value)}
              placeholder="如：预约小排畸超声"
            />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="home-todo-date">
              日期
            </label>
            <input
              id="home-todo-date"
              className="input"
              type="date"
              value={todoDate}
              onChange={(e) => setTodoDate(e.target.value)}
            />
          </div>
          {todoErr ? (
            <div className="note note--danger" role="alert">
              <Icon name="alert" />
              <span>{todoErr}</span>
            </div>
          ) : null}
          <button
            className="btn btn--primary btn--block"
            type="button"
            disabled={!todoTitle.trim() || todoBusy}
            onClick={saveTodo}
          >
            保存
          </button>
        </div>
      </Sheet>
    </div>
  );
}
