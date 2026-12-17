import { useMemo } from 'react';
import { useApp, activeBabyOf, birthOf, eventsOf } from '../data/store';
import { TopBar } from '../ui/components';
import { addDays, fmtCN, ymdOf } from '../lib/date';
import { fmtMin, sleepStats, type SleepLike } from '../lib/nb/core';

/**
 * 给医生看的一周记录。
 *
 * 为什么单独做一页，而不是把 JSON 备份改个格式：
 *  - 医生不会读 JSON，也不会为了看几行数字去装一个 App。他们需要的是
 *    「一周里吃了几次、睡多久、尿便几次、体温最高多少」这一页纸。
 *  - 记录页是给父母自己看的，按小时排、带撤销；这一页是给门诊看的，
 *    按天聚合、去掉交互，打印出来字要够大。
 *
 * 打印用浏览器自带的「打印 → 存为 PDF」，不引入 PDF 库：
 * 一个是为了不把几十 KB 的依赖塞进只有 800KB 的产物，
 * 另一个是医生拿到的是标准 A4，任何医院的打印机都认。
 */
/**
 * 一格里的几个数，各自不许折行。
 *
 * 手机屏宽 358px 放七列，平均一列才 50px：「1 小时」会被拆成「1 小」和「时」，
 * 「36.9 ℃」拆成两行，医生扫一眼根本读不成数。所以按「一个数一个不可分块」排，
 * 折行只发生在块之间（数字与数字之间），不发生在数字与单位之间。
 */
function cellParts(list: string[]) {
  if (!list.length) return '—';
  return list.map(function (t, i) {
    return (
      <span className="rpt-nw" key={i}>
        {i ? ' · ' : ''}
        {t}
      </span>
    );
  });
}

export function ReportWeek({ go }: { go: (path: string) => void }) {
  const s = useApp();
  const today = s.today;

  const days = useMemo(
    function () {
      const out: string[] = [];
      for (let i = 6; i >= 0; i--) out.push(addDays(today, -i));
      return out;
    },
    [today]
  );

  /* 周报的喂养/睡眠/尿便/体温/体重都按当前宝宝过滤；页内切宝宝不重建组件，
     依赖里得带 activeId，否则切了还印着上一个孩子的数据。 */
  const ab0 = activeBabyOf(s.profile);
  const activeId = ab0 ? ab0.id : '';

  const data = useMemo(
    function () {
      const feeds = eventsOf('nb_feed');
      const pumps = eventsOf('nb_pump');
      const sleeps = eventsOf('nb_sleep');
      const diapers = eventsOf('nb_diaper');
      const temps = eventsOf('nb_temp');
      const weights = eventsOf('nb_weight');

      return days.map(function (d) {
        const dayFeeds = feeds.filter(function (e) {
          return ymdOf(e.at) === d;
        });
        const feedMin = dayFeeds.reduce(function (sum, e) {
          const p = e.payload as Record<string, unknown>;
          return sum + (Number(p.leftMin) || 0) + (Number(p.rightMin) || 0);
        }, 0);
        const feedMl = dayFeeds.reduce(function (sum, e) {
          const p = e.payload as Record<string, unknown>;
          return sum + (Number(p.volumeMl) || 0);
        }, 0);

        const pumpMl = pumps
          .filter(function (e) {
            return ymdOf(e.at) === d;
          })
          .reduce(function (sum, e) {
            return sum + (Number((e.payload as Record<string, unknown>).volumeMl) || 0);
          }, 0);

        const sleepItems: SleepLike[] = sleeps
          .filter(function (e) {
            return ymdOf(e.at) === d;
          })
          .map(function (e) {
            const p = e.payload as Record<string, unknown>;
            return { at: e.at, endAt: e.endAt, kind: p.kind as string | undefined };
          });
        const sl = sleepStats(sleepItems, d);

        const dayDiapers = diapers.filter(function (e) {
          return ymdOf(e.at) === d;
        });
        const wet = dayDiapers.filter(function (e) {
          const p = e.payload as Record<string, unknown>;
          return Boolean(p.wet) || p.kind === 'urine' || p.kind === 'mixed';
        }).length;
        const stool = dayDiapers.filter(function (e) {
          const p = e.payload as Record<string, unknown>;
          return p.kind === 'stool' || p.kind === 'mixed';
        }).length;

        const dayTemps = temps
          .filter(function (e) {
            return ymdOf(e.at) === d;
          })
          .map(function (e) {
            return Number((e.payload as Record<string, unknown>).celsius) || 0;
          })
          .filter(function (v) {
            return v > 0;
          });

        const dayWeights = weights.filter(function (e) {
          return ymdOf(e.at) === d;
        });
        const weightG = dayWeights.length
          ? Number((dayWeights[dayWeights.length - 1].payload as Record<string, unknown>).grams) || 0
          : 0;

        return {
          d: d,
          feeds: dayFeeds.length,
          feedMin: feedMin,
          feedMl: feedMl,
          pumpMl: pumpMl,
          sleepMin: sl.totalMin,
          sleepSessions: sl.sessions,
          wet: wet,
          stool: stool,
          tempMax: dayTemps.length ? Math.max.apply(null, dayTemps) : 0,
          tempCount: dayTemps.length,
          weightG: weightG,
        };
      });
    },
    [days, s.events, activeId]
  );

  const totals = data.reduce(
    function (acc, r) {
      acc.feeds += r.feeds;
      acc.feedMin += r.feedMin;
      acc.feedMl += r.feedMl;
      acc.pumpMl += r.pumpMl;
      acc.sleepMin += r.sleepMin;
      acc.wet += r.wet;
      acc.stool += r.stool;
      acc.daysWithData += r.feeds + r.sleepSessions + r.wet + r.stool + r.tempCount > 0 ? 1 : 0;
      return acc;
    },
    { feeds: 0, feedMin: 0, feedMl: 0, pumpMl: 0, sleepMin: 0, wet: 0, stool: 0, daysWithData: 0 }
  );

  const nb = birthOf(s.profile);
  const bornAt = nb ? nb.bornAt : '';
  /* 只有一个宝宝时不写名字：标题里那句「宝宝」就够，写上去反而是画蛇添足 */
  const baby = activeBabyOf(s.profile);
  const babyName = (s.profile.babies || []).length > 1 && baby ? baby.name : '';
  const hasAny = totals.daysWithData > 0;

  return (
    <div className="page page--report">
      <TopBar eyebrow="门诊携带" title="一周记录" />
      <div className="report-head">
        {/* 双胎/二胎时把名字写进标题：这张纸是要递给医生的，
            两页纸长得一模一样、只差数据，没有名字分不清是谁的 */}
        <div className="report-title">{babyName ? babyName + '一周喂养与睡眠记录' : '宝宝一周喂养与睡眠记录'}</div>
        <div className="report-sub">
          {fmtCN(days[0])} 至 {fmtCN(days[6])}
          {bornAt ? ' · 出生 ' + fmtCN(bornAt.slice(0, 10)) : ''}
        </div>
      </div>

      {!hasAny ? (
        <div className="note">
          <span>这一周还没有记录。喂养、睡眠、尿便、体温记进来之后，这里会自动汇总成一张表。</span>
        </div>
      ) : (
        <>
          <div className="report-sum">
            <div>
              <b>{totals.feeds}</b>
              <span>次喂养</span>
            </div>
            <div>
              <b>{fmtMin(totals.sleepMin)}</b>
              <span>总睡眠</span>
            </div>
            <div>
              <b>{totals.wet}</b>
              <span>次湿尿布</span>
            </div>
            <div>
              <b>{totals.stool}</b>
              <span>次大便</span>
            </div>
          </div>

          <table className="report-table">
            <thead>
              <tr>
                <th>日期</th>
                <th>喂养</th>
                <th>吸奶</th>
                <th>睡眠</th>
                <th>尿/便</th>
                <th>体温</th>
                <th>体重</th>
              </tr>
            </thead>
            <tbody>
              {data.map(function (r) {
                return (
                  <tr key={r.d}>
                    <td>
                      <span className="rpt-nw">{r.d.slice(5)}</span>
                    </td>
                    <td>
                      {cellParts(
                        ([] as string[])
                          .concat(r.feeds ? [r.feeds + ' 次'] : [])
                          .concat(r.feedMin ? [r.feedMin + ' 分'] : [])
                          .concat(r.feedMl ? [r.feedMl + ' ml'] : [])
                      )}
                    </td>
                    <td>{cellParts(r.pumpMl ? [r.pumpMl + ' ml'] : [])}</td>
                    <td>{cellParts(r.sleepMin ? [fmtMin(r.sleepMin)] : [])}</td>
                    <td>{cellParts(r.wet || r.stool ? [r.wet + ' / ' + r.stool] : [])}</td>
                    <td>{cellParts(r.tempMax ? [r.tempMax.toFixed(1) + ' ℃'] : [])}</td>
                    <td>{cellParts(r.weightG ? [(r.weightG / 1000).toFixed(2) + ' kg'] : [])}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="report-note">
            「尿 / 便」为该日湿尿布与大本次数；体温取当天最高值，未记录为空。睡眠按入睡那天归属，跨夜不拆分。
          </div>
        </>
      )}

      <div className="report-foot">
        本表由父母自行记录，仅供门诊沟通参考，不作为诊断依据。数据来自「暖橙育儿工作台」。
      </div>

      <div className="report-actions">
        <button className="btn btn--primary btn--block" type="button" onClick={() => window.print()}>
          打印 / 存为 PDF
        </button>
        <button className="btn btn--ghost btn--block" type="button" onClick={() => go('/nb')}>
          返回
        </button>
      </div>
    </div>
  );
}
