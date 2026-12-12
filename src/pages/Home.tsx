import { useApp, birthOf, belongsToActiveBaby, doneNodeIds } from '../data/store';
import { Fragment, useEffect, useState } from 'react';
import { BabyNow } from './HomeBaby';
import { getToken } from '../data/auth';
import { daysSince, fetchNews, type NewsItem } from '../data/news';
import { gestationOf, nextOf, roadmapOf } from '../lib/derive';
import { diffDays, fmtDot, relDays } from '../lib/date';
import { stateLabel } from '../lib/schedule';
import { Disclaimer, EvidenceBadge, Ring, SectionHead, SourceChip, StateBadge, todayLabel } from '../ui/components';
import { Icon } from '../ui/icons';
import { PreviewChip } from '../ui/preview';
import { KNOWLEDGE } from '../knowledge/items';
import { flagsOf } from '../lib/redflags';
import { STAGE_SPANS, ageLabel, pickStage } from '../lib/growth/core';
import { stageOf } from '../lib/growth/stages';
import {
  CHECKUP_FROM,
  CHECKUP_TO,
  checkupHint,
  homePhase,
  monthProgress,
  puerperiumProgress,
  type HomePhase,
} from '../lib/home/phase';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

/** 首页的资讯摘要：只取最近 30 天里热度最高的 3 条。
 *  拉取失败或还没推送过就整块不渲染 —— 首页不该因为外部源挂了多出一张空卡片。 */
function HomeNews({ go }: { go: (path: string) => void }) {
  const s = useApp();
  const [items, setItems] = useState<NewsItem[]>([]);
  const [total, setTotal] = useState(0);

  useEffect(function () {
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
  }, [s.today]);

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

/** 产褥期首屏：产后第几天 + 42 天进度 + 一个主行动。
 *
 *  2026-12-09 v2：底部原本是「宝宝日龄 第 12 天 / 产褥期 还剩 30 天 / 恢复明细」，
 *  而大字已经是「12 天」、环形已是「12/42」、指标块还有一格「产后 12 天」——
 *  同一个数字在一屏里出现三次，等于什么都没强调。删到底部只留主行动。 */
function PostpartumHero({ ph, go }: { ph: HomePhase; go: (p: string) => void }) {
  return (
    <div className="hero">
      <div className="hero__row">
        <div>
          <span className="hero__label">产褥期{ph.demo ? ' · 预演' : ''}</span>
          <div className="hero__week">
            <span className="hero__num">{ph.postDay}</span>
            <span className="hero__unit">天</span>
            <span className="hero__month">产后第 {ph.week} 周</span>
          </div>
          <div className="hero__meta">
            分娩 <strong>{fmtDot(ph.bornAt)}</strong>
            <span className="hero__meta-sep">·</span>
            {/* 260px 的文本列里「距产褥期结束 30 天」会把整行挤成两行，
                而且第 1 行尾只剩一个「·」孤零零挂着。压成「还剩 30 天」。 */}
            <span className="hero__meta-item">
              {ph.toEnd > 0 ? '还剩 ' + ph.toEnd + ' 天' : '今天结束'}
            </span>
          </div>
        </div>
        <Ring progress={puerperiumProgress(ph)} value={ph.postDay + '/42'} cap="产褥期" />
      </div>
      <button className="hero__cta" type="button" onClick={() => go('/birth')}>
        记今天的恢复情况
        <Icon name="chevron" size={16} />
      </button>
    </div>
  );
}

/** 婴儿期首屏：月龄 + 本月进度。不再提孕周与产检。 */
function InfantHero({ ph, stage, go }: { ph: HomePhase; stage: string; go: (p: string) => void }) {
  return (
    <div className="hero">
      <div className="hero__row">
        <div>
          <span className="hero__label">婴儿期{ph.demo ? ' · 预演' : ''}</span>
          <div className="hero__week">
            <span className="hero__num">{ph.age.months}</span>
            <span className="hero__unit">月</span>
            {ph.age.days > 0 ? <span className="hero__day">{ph.age.days} 天</span> : null}
            {/* 胶囊留给阶段名：月龄已经在左边讲过了，再写一遍是重复 */}
            {stage ? <span className="hero__month">{stage}</span> : null}
          </div>
          <div className="hero__meta">
            出生 <strong>{fmtDot(ph.bornAt)}</strong>
          </div>
        </div>
        <Ring progress={monthProgress(ph)} value={ph.age.months + ' 月'} cap="本月进度" />
      </div>
      <button className="hero__cta" type="button" onClick={() => go('/growth')}>
        看本阶段该做什么
        <Icon name="chevron" size={16} />
      </button>
    </div>
  );
}

export function Home({ go }: { go: (path: string) => void }) {
  const s = useApp();
  const g = gestationOf(s.profile, s.today);
  const nodes = roadmapOf(s.profile, s.today, doneNodeIds());
  const next = nextOf(nodes);
  const todos = s.events.filter(function (e) {
    return e.type === 'todo' && !e.deletedAt;
  });
  /* 今日已记：只数落在预览日期当天的记录。
     预览日期 ≠ 真实日期时，用户看的是「那天记了什么」，所以跟 s.today 走。 */
  const todayCount = s.events.filter(function (e) {
    /* 多宝时只数当前宝宝的：两个孩子各记两笔就是 4 笔，首页不该显示成「今日 4 条」 */
    return !e.deletedAt && belongsToActiveBaby(e) && String(e.at || '').slice(0, 10) === s.today;
  }).length;
  const myth = KNOWLEDGE.filter(function (k) {
    return k.kind === 'myth';
  })[0];
  const reds = flagsOf('pregnancy').slice(0, 3);
  const nbB = birthOf(s.profile);
  const bornReal = (nbB && nbB.bornAt) || (s.profile.birth && s.profile.birth.at) || '';
  const hasBorn = /^\d{4}-\d{2}-\d{2}/.test(bornReal);
  // 与成长页同口径：没登记出生日期但预览日期已过预产期 → 按预产期预演
  const eddHome = !hasBorn && /^\d{4}-\d{2}-\d{2}/.test(s.profile.lmp || '') ? gestationOf(s.profile, s.realToday).edd : '';
  const gDemo = Boolean(eddHome && s.previewDate && diffDays(eddHome, s.previewDate) >= 0);
  const bornAt = hasBorn ? bornReal : gDemo ? eddHome : '';
  const gp = /^\d{4}-\d{2}-\d{2}/.test(bornAt) ? pickStage(bornAt, s.today) : null;
  const gStage = gp && gp.kind === 'stage' && gp.stage ? stageOf(gp.stage) : null;
  /* 首屏胶囊要短：STAGE_SPANS 的 span 是「42 天—6 月」，name 是「产后 42 天 — 6 月龄」，
     后者在 390 屏上会把「1 月 29 天」这一行挤到换行。 */
  const gSpan = gp && gp.kind === 'stage' && gp.stage
    ? STAGE_SPANS.filter(function (x) { return x.key === gp.stage; })[0] || null
    : null;
  /* 成长入口的一行副标题。
     原来是整段 SectionHead 的 sub，句子更长（「预演 · 按预产期看这一段（不含真实记录）」）；
     收进入口格后一行只有约 150px，13px 中文约 11 字，所以按语义各留最短的说法：
     没登记 / 预演 / 正常，完整的阶段名在页内，首屏不重复。 */
  const gSub = !/^\d{4}-\d{2}-\d{2}/.test(bornAt)
    ? '登记后按月龄'
    : gDemo
      ? '预演 · 按预产期'
      : gStage
        ? '按月龄看'
        : gp && gp.kind === 'newborn'
          ? '先走新生儿'
          : '阶段 · 辅食 · 疫苗';

  /* 阶段判定只在这里做一次，后面的首屏、指标块、下一步、快捷记录都从 ph 取，
     避免「某一块还是孕期、某一块已经产后」这种拼接错位。 */
  const ph = homePhase({ bornAt: bornReal, edd: g.edd, today: s.today, previewDate: s.previewDate });

  return (
    <div className="page page--home">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">{todayLabel(s.today)}</div>
          <div className="topbar__title">
            {greeting()}，{s.user && s.user.displayName ? s.user.displayName : '准妈妈'}
          </div>
        </div>
        <div className="topbar__actions">
          <PreviewChip />
          <button className="iconbtn" type="button" aria-label="提醒" onClick={() => go('/timeline')}>
            <Icon name="bell" size={20} />
          </button>
        </div>
      </div>

      {/* 信息区：孕期 / 产褥期 / 婴儿期三套首屏 */}
      {ph.kind === 'postpartum' ? (
        <PostpartumHero ph={ph} go={go} />
      ) : ph.kind === 'infant' ? (
        <InfantHero ph={ph} stage={gSpan ? gSpan.span : ''} go={go} />
      ) : (
        <div className="hero">
          <div className="hero__row">
            <div>
              <span className="hero__label">孕期 · 第 {g.trimester} 阶段</span>
              <div className="hero__week">
                <span className="hero__num">{g.weeks}</span>
                <span className="hero__unit">周</span>
                <span className="hero__day">{g.dayInWeek} 天</span>
                <span className="hero__month">{g.monthLabel}</span>
              </div>
              <div className="hero__meta">
                预产期 <strong>{fmtDot(g.edd)}</strong>
                <span className="hero__meta-sep">·</span>
                {/* 原来这里写「已孕 181 天」，与左边「25 周 6 天」是同一件事的两种单位；
                    对孕晚期的人来说「还有多少天」才是每天要看的那一个数。 */}
                <span className="hero__meta-item">
                  {g.remaining >= 0 ? '还有 ' + g.remaining + ' 天' : '已过预产期 ' + -g.remaining + ' 天'}
                </span>
              </div>
            </div>
            <Ring progress={g.progress} value={Math.round(g.progress * 100) + '%'} cap="孕期进度" />
          </div>
          <button className="hero__cta" type="button" onClick={() => go('/log')}>
            记录今天的身体信号
            <Icon name="chevron" size={16} />
          </button>
        </div>
      )}

      {/* 宝宝这一周：只在孕期出现。放在首屏卡下面、任务区上面 ——
          这是孕期首页唯一「与今天无关但每天都想看」的一块信息。 */}
      {ph.kind === 'pregnancy' ? <BabyNow weeks={g.weeks} dayInWeek={g.dayInWeek} today={s.today} /> : null}

      {/* 桌面端两列：左列「今天」，右列「其他入口」。
          移动端 .home-cols 是普通块级，阅读顺序与之前一致。 */}
      <div className="home-cols">
      <div className="home-col">

      <div className="section">
        <div className="tiles">
          {/* 第一格三阶段统一成「今天记了几条」。
              原来孕期写「当前孕周 25 周」、产褥期写「产后 12 天」、婴儿期写「月龄 3 月」——
              三处都是把上面大字又说了一遍，而首页真正缺的那个数（今天有没有记）反而没有。 */}
          <button
            className={'tile' + (todayCount > 0 ? ' tile--on' : '')}
            type="button"
            onClick={() => go(ph.kind === 'pregnancy' ? '/log' : ph.kind === 'postpartum' ? '/birth/log' : '/nb')}
          >
            <div className="tile__label">今天已记</div>
            <div className="tile__value">
              {todayCount}
              <span className="tile__unit">条</span>
            </div>
            <div className="tile__sub">{todayCount > 0 ? '点开可补记' : '还没记录'}</div>
          </button>

          <button className="tile" type="button" onClick={() => go('/timeline')}>
            <div className="tile__label">待办</div>
            <div className="tile__value">
              {todos.length}
              <span className="tile__unit">项</span>
            </div>
            <div className="tile__sub">{todos.length ? '点开看时间' : '暂无'}</div>
          </button>

          {ph.kind === 'pregnancy' ? (
            <button className="tile" type="button" onClick={() => go('/log')}>
              <div className="tile__label">产检完成</div>
              <div className="tile__value">
                {nodes.filter(function (n) {
                  return n.state === 'done';
                }).length}
                <span className="tile__unit">/{nodes.length}</span>
              </div>
              <div className="tile__sub">{next ? relDays(next.start, s.today) : '已全部完成'}</div>
            </button>
          ) : ph.kind === 'postpartum' ? (
            <button className="tile" type="button" onClick={() => go('/birth/checkup')}>
              <div className="tile__label">42 天复查</div>
              {/* 大字位必须放数字或明确的短词。原来这里放 '未到'，在 --fs-xl 的
                  数字位里显示成一个大号形容词，既不像指标也不像状态。 */}
              <div className="tile__value">
                {ph.checkup === 'before' ? CHECKUP_FROM - ph.postDay : ph.checkup === 'due' ? '本周' : '已过'}
                {ph.checkup === 'before' ? <span className="tile__unit">天</span> : null}
              </div>
              <div className="tile__sub">
                {ph.checkup === 'before'
                  ? '产后第 ' + CHECKUP_FROM + ' 天起'
                  : ph.checkup === 'due'
                    ? CHECKUP_FROM + '–' + CHECKUP_TO + ' 天窗口'
                    : '尽快补上'}
              </div>
            </button>
          ) : (
            <button className="tile" type="button" onClick={() => go('/growth')}>
              <div className="tile__label">出生天数</div>
              <div className="tile__value">
                {ph.age.totalDays}
                <span className="tile__unit">天</span>
              </div>
              <div className="tile__sub">{ageLabel(ph.age)}</div>
            </button>
          )}
        </div>
      </div>

      {/* 任务区：孕检路线图只在孕期有意义，产后要换成当前阶段该做的事 */}
      <div className="section">
        <SectionHead
          title={ph.kind === 'pregnancy' ? '下一步' : '现在该做'}
          sub={
            ph.kind === 'pregnancy'
              ? '按孕周窗口自动排序'
              : ph.kind === 'postpartum'
                ? '产褥期 · 恢复与复查'
                : '按月龄给的阶段任务'
          }
          action="全部"
          onAction={() => go(ph.kind === 'pregnancy' ? '/log' : ph.kind === 'postpartum' ? '/birth' : '/growth')}
        />
        <div className="card card--flush">
          {ph.kind === 'pregnancy' && next ? (
            <button className="row" type="button" onClick={() => go('/log')}>
              <span className="row__icon">
                <Icon name="calendarCheck" size={19} />
              </span>
              <span className="row__body">
                <span className="row__title">
                  {next.name}
                  <StateBadge state={next.state} />
                </span>
                <span className="row__sub">
                  {stateLabel(next.state)} · {fmtDot(next.start)} – {fmtDot(next.end)} · {relDays(next.start, s.today)}
                </span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          ) : null}

          {ph.kind === 'postpartum' ? (
            <button className="row" type="button" onClick={() => go('/birth')}>
              <span className="row__icon">
                <Icon name="heart" size={19} />
              </span>
              <span className="row__body">
                <span className="row__title">今日恢复：恶露 · 伤口 · 体温</span>
                <span className="row__sub">产后第 {ph.postDay} 天 · 异常信号会直接标红</span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          ) : null}

          {ph.kind === 'postpartum' && ph.checkup !== 'before' ? (
            <button className="row" type="button" onClick={() => go('/birth/checkup')}>
              <span className="row__icon">
                <Icon name="calendar" size={19} />
              </span>
              <span className="row__body">
                <span className="row__title">42 天复查：妈妈 12 项 · 宝宝 11 项</span>
                <span className="row__sub">{checkupHint(ph)}</span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          ) : null}

          {ph.kind === 'infant' ? (
            <button className="row" type="button" onClick={() => go('/growth')}>
              <span className="row__icon">
                <Icon name="activity" size={19} />
              </span>
              <span className="row__body">
                <span className="row__title">本阶段任务：发育与喂养</span>
                <span className="row__sub">
                  {gSpan ? gSpan.span + ' · ' : ''}
                  {ageLabel(ph.age)}
                </span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          ) : null}

          {todos.slice(0, 2).map(function (t) {
            return (
              <button className="row" key={t.id} type="button" onClick={() => go('/timeline')}>
                <span className="row__icon">
                  <Icon name="bell" size={18} />
                </span>
                <span className="row__body">
                  <span className="row__title">{String(t.payload.title || '待办')}</span>
                  <span className="row__sub">{relDays(t.at, s.today)}</span>
                </span>
                <span className="row__trail">
                  <Icon name="chevron" size={16} />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 工具区：记录项按阶段换，产后不再出现「胎动」「宫缩」 */}
      <div className="section">
        <SectionHead
          title="快捷记录"
          sub={ph.kind === 'pregnancy' ? '单手可达，247 拇指区' : ph.kind === 'postpartum' ? '产后重点：恶露、体温、情绪' : '喂养、尿便、体重'}
        />
        <div className="tiles">
          {ph.kind === 'pregnancy' ? (
            <Fragment>
              <button className="tile" type="button" onClick={() => go('/log')}>
                <div className="tile__label">
                  <Icon name="heart" size={18} />
                </div>
                <div className="tile__value" style={{ fontSize: 14 }}>
                  胎动
                </div>
              </button>
              <button className="tile" type="button" onClick={() => go('/log')}>
                <div className="tile__label">
                  <Icon name="timer" size={18} />
                </div>
                <div className="tile__value" style={{ fontSize: 14 }}>
                  宫缩
                </div>
              </button>
              <button className="tile" type="button" onClick={() => go('/log')}>
                <div className="tile__label">
                  <Icon name="scale" size={18} />
                </div>
                <div className="tile__value" style={{ fontSize: 14 }}>
                  体重血压
                </div>
              </button>
            </Fragment>
          ) : ph.kind === 'postpartum' ? (
            <Fragment>
              <button className="tile" type="button" onClick={() => go('/birth/log')}>
                <div className="tile__label">
                  <Icon name="drop" size={18} />
                </div>
                <div className="tile__value" style={{ fontSize: 14 }}>
                  恶露
                </div>
              </button>
              <button className="tile" type="button" onClick={() => go('/birth/log')}>
                <div className="tile__label">
                  <Icon name="activity" size={18} />
                </div>
                <div className="tile__value" style={{ fontSize: 14 }}>
                  体温
                </div>
              </button>
              <button className="tile" type="button" onClick={() => go('/birth/log')}>
                <div className="tile__label">
                  <Icon name="heart" size={18} />
                </div>
                <div className="tile__value" style={{ fontSize: 14 }}>
                  情绪
                </div>
              </button>
            </Fragment>
          ) : (
            <Fragment>
              <button className="tile" type="button" onClick={() => go('/nb/feed')}>
                <div className="tile__label">
                  <Icon name="timer" size={18} />
                </div>
                <div className="tile__value" style={{ fontSize: 14 }}>
                  喂养
                </div>
              </button>
              <button className="tile" type="button" onClick={() => go('/nb/diaper')}>
                <div className="tile__label">
                  <Icon name="drop" size={18} />
                </div>
                <div className="tile__value" style={{ fontSize: 14 }}>
                  尿便
                </div>
              </button>
              <button className="tile" type="button" onClick={() => go('/nb/growth')}>
                <div className="tile__label">
                  <Icon name="scale" size={18} />
                </div>
                <div className="tile__value" style={{ fontSize: 14 }}>
                  体重
                </div>
              </button>
            </Fragment>
          )}
        </div>
      </div>

      </div>
      <div className="home-col">

      {/* 更多功能：8 个二级页入口合成一个网格。
          2026-12-09 v2：原来这里是 7 组「区块标题 + 单行卡片」，每组约 100px、
          7 组就是 700px 的纯导航，把「今天该做什么」挤到第二屏之后；
          其中「今日恢复」「42 天复查」在「现在该做」里已经各有一条，重复了两遍。 */}
      <div className="section">
        <SectionHead title="更多功能" sub="按当前阶段可进" />
        <div className="entries">
          <button className="entry" type="button" onClick={() => go('/birth')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="heart" size={18} />
              </span>
              <span className="entry__title">分娩与产褥</span>
            </span>
            <span className="entry__sub">
                {ph.kind === 'pregnancy' ? '入院信号 · 记录' : '恶露 · 伤口 · 体温'}
              </span>
          </button>
          <button className="entry" type="button" onClick={() => go('/birth/nanny')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="user" size={18} />
              </span>
              <span className="entry__title">请月嫂</span>
            </span>
            <span className="entry__sub">12 道面试题 · 红旗</span>
          </button>
          <button className="entry" type="button" onClick={() => go('/birth/checkup')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="calendarCheck" size={18} />
              </span>
              <span className="entry__title">42 天复查</span>
            </span>
            <span className="entry__sub">妈妈 12 · 宝宝 11</span>
          </button>
          <button className="entry" type="button" onClick={() => go('/nb')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="baby" size={18} />
              </span>
              <span className="entry__title">新生儿喂养</span>
            </span>
            <span className="entry__sub">喂养 · 黄疸 · 尿便</span>
          </button>
          <button className="entry" type="button" onClick={() => go('/growth')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="activity" size={18} />
              </span>
              <span className="entry__title">婴儿成长</span>
            </span>
            <span className="entry__sub">{gSub}</span>
          </button>
          <button className="entry" type="button" onClick={() => go('/meal')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="clock" size={18} />
              </span>
              <span className="entry__title">月子餐</span>
            </span>
            <span className="entry__sub">42 天六餐 · 采购</span>
          </button>
          <button className="entry" type="button" onClick={() => go('/pick')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="file" size={18} />
              </span>
              <span className="entry__title">选品清单</span>
            </span>
            <span className="entry__sub">必需项 · 安全标准 · 别买</span>
          </button>
          <button className="entry" type="button" onClick={() => go('/name')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="moon" size={18} />
              </span>
              <span className="entry__title">八字取名</span>
            </span>
            <span className="entry__sub">四柱排盘 · 取字</span>
          </button>
          <button className="entry" type="button" onClick={() => go('/coop')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="users" size={18} />
              </span>
              <span className="entry__title">双亲协作</span>
            </span>
            <span className="entry__sub">{s.user ? '已登录 · 共用记录' : '邀请码 · 仅本机'}</span>
          </button>
          {/* 故事独占一行：它是这个站里唯一「不为完成任务、只是陪孩子」的入口。
              挤在两列网格里会被读成又一个待办；9 格奇数也会在右下留个洞。 */}
          <button className="entry entry--wide" type="button" onClick={() => go('/story')}>
            <span className="entry__head">
              <span className="entry__icon">
                <Icon name="book" size={18} />
              </span>
              <span className="entry__title">睡前故事</span>
              <span className="entry__badge">每天换</span>
            </span>
            <span className="entry__sub">胎教到 6 岁 · 今天 3 篇 · 另有长篇</span>
          </button>
        </div>
      </div>

      {/* 知识区 */}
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

      {/* 资讯——内容来自外部媒体，只在首页露 3 条，避免喧宾夺主 */}
      <HomeNews go={go} />

      {/* 就医红线 */}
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
      </div>

      <Disclaimer />
    </div>
  );
}
