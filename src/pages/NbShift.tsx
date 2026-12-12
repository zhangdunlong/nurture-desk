import { useMemo, useState } from 'react';
import { Disclaimer, NB_TABS, SectionHead, SubTabs, TopBar } from '../ui/components';
import { Icon } from '../ui/icons';
import { copyToClipboard } from '../lib/clipboard';
import { shiftSummary } from '../lib/nb/shift';
import { dayAge, nowISO, SITE_LABEL, TEMP_BAND_LABEL, tempBand } from '../lib/nb/core';
import { useNb } from './Nb';

const SPANS: [number, string][] = [
  [8, '8 小时'],
  [12, '12 小时'],
  [24, '24 小时'],
];

export function NbShift() {
  const n = useNb();
  const [hours, setHours] = useState(12);
  const [msg, setMsg] = useState('');

  const sum = useMemo(
    function () {
      if (!n.birth) return null;
      const now = nowISO();
      const nowMs = new Date(now).getTime();
      const inWin = function (at: string): boolean {
        const t = new Date(at.length <= 10 ? at + 'T12:00' : at).getTime();
        return nowMs - t <= hours * 3600000;
      };

      const hits: string[] = [];
      let hot = 0;
      n.temps.forEach(function (t) {
        if (inWin(t.at) && t.celsius >= 38 && t.celsius > hot) hot = t.celsius;
      });
      if (hot > 0) hits.push('体温 ' + hot.toFixed(1) + '℃ 达 38℃ 发热线');
      if (
        n.jaundices.some(function (j) {
          return inWin(j.at) && j.site === 'palms_soles';
        })
      ) {
        hits.push('黄染蔓延至手心脚心');
      }
      if (
        n.diapers.some(function (d) {
          return inWin(d.at) && d.stoolColor === 'pale';
        })
      ) {
        hits.push('大便呈陶土色');
      }

      return shiftSummary({
        now: now,
        hours: hours,
        bornAt: n.birth.bornAt,
        birthWeightG: n.birth.birthWeightG,
        feeds: n.feeds,
        diapers: n.diapers,
        temps: n.temps,
        jaundices: n.jaundices,
        weights: n.weights,
        hits: hits,
      });
    },
    [n, hours]
  );

  if (!n.birth) {
    return (
      <div className="page">
        <SubTabs items={NB_TABS} label="新生儿喂养导航" />
        <TopBar eyebrow="新生儿" title="夜班交班" />
        <div className="card">
          <div className="empty">先录入出生信息，再来生成交班小结</div>
        </div>
      </div>
    );
  }

  const age = dayAge(n.birth.bornAt, n.s.today);

  async function doCopy() {
    if (!sum) return;
    const ok = await copyToClipboard(sum.text);
    setMsg(ok ? '已复制，可以直接粘到微信里发给接手的人' : '复制没成功，长按上面的文字手动复制');
  }

  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow={'新生儿 · 出生第 ' + age + ' 天'} title="夜班交班" />

      <div className="note">
        <Icon name="info" />
        <span>只汇总这段时间里记过的数字，不替你下结论。喂奶、换尿布时顺手记，交班时才有东西可交。</span>
      </div>

      <div className="section">
        <SectionHead title="统计区间" sub="按「现在往前推」算，不是按日历日" />
        <div className="seg">
          {SPANS.map(function (s) {
            return (
              <button
                key={s[0]}
                type="button"
                className={'seg__btn' + (hours === s[0] ? ' seg__btn--on' : '')}
                onClick={() => {
                  setHours(s[0]);
                  setMsg('');
                }}
              >
                {s[1]}
              </button>
            );
          })}
        </div>
      </div>

      {sum ? (
        <>
          <div className="section">
            <div className="tiles">
              <div className="tile">
                <div className="tile__label">喂养</div>
                <div className="tile__value">
                  {sum.feedCount}
                  <span className="tile__unit">次</span>
                </div>
              </div>
              <div className="tile">
                <div className="tile__label">尿 / 便</div>
                <div className="tile__value">
                  {sum.wet}/{sum.stool}
                  <span className="tile__unit">次</span>
                </div>
              </div>
              <div className="tile">
                <div className="tile__label">最近体温</div>
                <div className="tile__value">
                  {sum.tempLast ? sum.tempLast.celsius.toFixed(1) : '—'}
                  <span className="tile__unit">{sum.tempLast ? '℃' : ''}</span>
                </div>
              </div>
            </div>
            {sum.tempLast ? (
              <div
                className={
                  'sheet-hint' + (tempBand(sum.tempLast.celsius) === 'fever' ? ' sheet-hint--danger' : '')
                }
              >
                体温档位：{TEMP_BAND_LABEL[tempBand(sum.tempLast.celsius)]}
                {sum.tempMin !== undefined && sum.tempMax !== undefined && sum.tempMax !== sum.tempMin
                  ? ' · 区间 ' + sum.tempMin.toFixed(1) + '–' + sum.tempMax.toFixed(1) + '℃'
                  : ''}
              </div>
            ) : null}
            {sum.jaundiceSite ? <div className="sheet-hint">最近黄疸部位：{SITE_LABEL[sum.jaundiceSite]}</div> : null}
          </div>

          <div className="section">
            <SectionHead title="交班文本" sub={sum.from.slice(5, 10).replace('-', '/') + ' ' + sum.from.slice(11, 16) + ' 起'} />
            <pre className="nb-shift-text">{sum.text}</pre>
            <button className="btn btn--primary btn--block mt3" type="button" onClick={() => void doCopy()}>
              <Icon name="copy" size={16} /> 复制交班小结
            </button>
            {msg ? <div className="sheet-hint">{msg}</div> : null}
          </div>

          {sum.hits.length ? (
            <div className="note note--danger">
              <Icon name="alert" />
              <span>这段记录里有需要立刻处理的情况：{sum.hits.join('；')}。不要交接观察，直接就医。</span>
            </div>
          ) : null}
        </>
      ) : (
        <div className="card">
          <div className="empty">还没有记录，先记一次喂奶或换尿布</div>
        </div>
      )}

      <Disclaimer />
    </div>
  );
}
