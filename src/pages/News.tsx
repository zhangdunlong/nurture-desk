import { useEffect, useState } from 'react';
import { getToken } from '../data/auth';
import {
  catLabel,
  daysSince,
  fetchNews,
  NEWS_CATS,
  refreshNews,
  TIER_LABEL,
  type NewsItem,
  type NewsPayload,
  type NewsResult,
} from '../data/news';
import { useApp } from '../data/store';
import { Icon } from '../ui/icons';
import { TopBar } from '../ui/components';

const WINDOWS: [number, string][] = [
  [7, '近 7 天'],
  [30, '近 30 天'],
  [0, '全部'],
];

function mdOf(iso: string): string {
  if (!iso || iso.length < 10) return '';
  return iso.slice(5, 7) + '/' + iso.slice(8, 10);
}

function inWindow(item: NewsItem, days: number, today: string): boolean {
  if (!days) return true;
  const d = daysSince(item.publishedAt, today);
  return d >= 0 && d <= days;
}

function NewsCard({ it }: { it: NewsItem }) {
  const also = it.alsoIn || [];
  return (
    <article className="news-card">
      <div className="news-card__meta">
        <span className={'news-tier news-tier--' + it.sourceTier}>{TIER_LABEL[it.sourceTier] || '媒体'}</span>
        <span className="news-card__src">{it.sourceName}</span>
        <span className="news-card__sep">·</span>
        <span className="news-card__date">{mdOf(it.publishedAt)}</span>
        {(it.sourceCount || 0) > 1 ? (
          <span className="news-card__multi">{it.sourceCount} 家同时报道</span>
        ) : null}
      </div>
      <a className="news-card__title" href={it.url} target="_blank" rel="noopener noreferrer">
        {it.title}
      </a>
      {it.summary ? <p className="news-card__sum">{it.summary}</p> : null}
      <div className="news-card__foot">
        <span className="news-card__cat">{catLabel(it.category)}</span>
        {also.length ? (
          <span className="news-card__also">
            另见
            {also.slice(0, 2).map(function (a, i) {
              return (
                <a key={i} className="news-card__alsolink" href={a.url} target="_blank" rel="noopener noreferrer">
                  {a.sourceName}
                </a>
              );
            })}
          </span>
        ) : null}
        <span className="news-card__go">
          原文
          <Icon name="external" size={13} />
        </span>
      </div>
    </article>
  );
}

export function News() {
  const s = useApp();
  const [cat, setCat] = useState('all');
  const [win, setWin] = useState(30);
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<NewsPayload>({ format: '', generatedAt: '', items: [] });
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [msgBad, setMsgBad] = useState(false);

  function apply(r: NewsResult) {
    setPayload(r.payload);
    setStale(r.stale);
    setError(r.error);
    setLoading(false);
  }

  /** 让手机立刻抓一次，等它跑完再更新这一页。已经在抓时服务端不会重复起。 */
  function startRefresh() {
    setBusy(true);
    setMsg('');
    refreshNews(getToken()).then(function (r) {
      setBusy(false);
      setMsgBad(!r.ok);
      setMsg(r.ok ? r.message : '没抓成：' + r.message);
      if (r.payload) {
        setPayload(r.payload);
        setStale(false);
        setError('');
        setLoading(false);
      }
    });
  }

  useEffect(function () {
    let alive = true;
    fetchNews(getToken()).then(function (r) {
      if (!alive) return;
      apply(r);
      // 进页面时服务端刚好在自动抓（开机后 / 8 小时一次）：跟着等结果，别让用户看着旧数据发呆
      if (r.payload.job && r.payload.job.running && !r.stale) startRefresh();
    });
    return function () {
      alive = false;
    };
  }, []);

  const all = payload.items || [];
  const list = all.filter(function (it) {
    if (cat !== 'all' && it.category !== cat) return false;
    return inWindow(it, win, s.today);
  });

  // 只显示真正有内容的分类，避免 chip 一排全是空的
  const counts: Record<string, number> = {};
  for (let i = 0; i < all.length; i++) {
    if (!inWindow(all[i], win, s.today)) continue;
    counts[all[i].category] = (counts[all[i].category] || 0) + 1;
  }
  const cats = NEWS_CATS.filter(function (c) {
    return c[0] === 'all' || (counts[c[0]] || 0) > 0;
  });

  const srcOk = ((payload.stats && payload.stats.sources) || []).filter(function (x) {
    return x.ok;
  }).length;
  const srcAll = ((payload.stats && payload.stats.sources) || []).length;
  const age = daysSince(payload.generatedAt, s.today);

  return (
    <div className="page page--news">
      <TopBar
        eyebrow="只搬运原文 · 不改写 · 每条可溯源"
        title="母婴资讯"
        action={busy ? '正在抓取' : '重新抓取'}
        icon="download"
        disabled={busy}
        busy={busy}
        onAction={startRefresh}
      />

      <div className="news-head">
        <div className="news-head__row">
          <span className="news-head__k">最后更新</span>
          <span className="news-head__v">
            {payload.generatedAt ? payload.generatedAt.slice(5, 16).replace('T', ' ') : '还没抓取过'}
          </span>
        </div>
        <div className="news-head__row">
          <span className="news-head__k">信源</span>
          <span className="news-head__v">
            {srcAll ? srcOk + ' / ' + srcAll + ' 个可用' : '—'}
          </span>
        </div>
        <div className="news-head__row">
          <span className="news-head__k">库内</span>
          <span className="news-head__v">{all.length} 条</span>
        </div>
      </div>

      {msg ? (
        <div className={msgBad ? 'note note--warn' : 'note note--mild'} data-news-msg="1">
          <Icon name={msgBad ? 'alert' : 'info'} />
          <span>{msg}</span>
        </div>
      ) : null}
      {age >= 2 ? (
        <div className="note note--warn">
          <Icon name="alert" />
          <span>
            已经 {age} 天没有更新了。手机上的自动抓取可能一直没成功 —— 点右上角的抓取按钮立刻试一次；
            还不行就看看下面「抓取失败时怎么办」。
          </span>
        </div>
      ) : null}
      {stale && all.length > 0 ? (
        <div className="note">
          <Icon name="info" />
          <span>
            {error === 'unauthorized'
              ? '登录已过期，这一页显示的是本机缓存。刷新或重新登录后会自动更新。'
              : '这次没连上服务端，下面显示的是本机缓存的内容。'}
          </span>
        </div>
      ) : null}

      <div className="chips chips--wrap">
        {cats.map(function (c) {
          return (
            <button
              key={c[0]}
              type="button"
              className={'chip' + (cat === c[0] ? ' chip--on' : '')}
              onClick={function () {
                setCat(c[0]);
              }}
            >
              {c[1]}
              {c[0] !== 'all' ? <span className="chip__n">{counts[c[0]] || 0}</span> : null}
            </button>
          );
        })}
      </div>

      <div className="chips chips--wrap news-win">
        {WINDOWS.map(function (w) {
          return (
            <button
              key={w[0]}
              type="button"
              className={'chip chip--sm' + (win === w[0] ? ' chip--on' : '')}
              onClick={function () {
                setWin(w[0]);
              }}
            >
              {w[1]}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="empty">正在读取资讯…</div>
      ) : list.length === 0 ? (
        <div className="empty">
          {all.length === 0 ? (
            <div className="news-empty">
              <p>
                还没有任何资讯。服务端每 8 小时在手机上自动抓一次，电脑不用开机；想马上要，点右上角的抓取按钮。
              </p>
              <p className="small muted">
                抓取一次约 20 秒。抓不到时旧内容保持原样，不会被清空。
              </p>
            </div>
          ) : (
            '这个条件下暂时没有条目，换个时间范围看看。'
          )}
        </div>
      ) : (
        <div className="news-list">
          {list.map(function (it) {
            return <NewsCard key={it.id} it={it} />;
          })}
        </div>
      )}

      <div className="section">
        <div className="card news-about">
          <div className="news-about__h">这个模块怎么运作</div>
          <ul className="news-about__list">
            <li>
              <b>只搬运，不改写。</b>
              标题、摘要、链接都是原媒体的原文。没有摘要就是原媒体没提供，这里不会补写一段。
            </li>
            <li>
              <b>信源分三级。</b>
              官方 = 部委及其主管媒体、国际组织；媒体 = 主流媒体健康/教育频道；垂直 = 育儿垂类站。
              等级只用于排序加权，不代表内容一定正确。
            </li>
            <li>
              <b>同一个事件多家报道时合并成一条。</b>
              卡片上会写「N 家同时报道」，点「另见」可以直接跳到别家的原文。
            </li>
            <li>
              <b>抓取在手机上跑，不依赖电脑开机。</b>
              服务端每 8 小时自己抓一轮十二个信源，抓完直接写进手机的资讯库；
              点右上角的抓取按钮可以随时立刻来一轮（约 20 秒）。
            </li>
            <li>
              <b>抓取失败不会清空。</b>
              某个源改版或临时打不开时，它的条目会暂时消失，其余照常；如果一条都没抓到，库里的旧内容保持原样。
            </li>
          </ul>
          <div className="news-about__h">抓取失败时怎么办</div>
          <ol className="news-about__list">
            <li>先点右上角的抓取按钮手动来一轮，看页面顶部的提示；抓取在手机上跑，电脑不用开机。</li>
            <li>提示「网络不通」或一直没变化：看看手机当下有没有网，连上 Wi-Fi 再点一次。</li>
            <li>
              如果是某个源连续失败，多半是它改了页面结构 —— 改 <code>tools/news/sources.py</code>{' '}
              里那条的 <code>linkRe</code>，或者先把它注释掉（这个文件随服务端一起部署在手机上）。
            </li>
            <li>
              电脑端仍保留 <code>tools\news\run.cmd</code> 采集 + 推送（<code>/api/news/ingest</code>）：
              改完过滤规则想在电脑上先跑一版推上来时用，平时不需要它。
            </li>
          </ol>
          <p className="small muted news-about__foot">
            资讯只是「别人在说什么」，不构成建议。任何涉及用药、就医的判断，以「就医红线」和医生面诊为准。
          </p>
        </div>
      </div>
    </div>
  );
}
