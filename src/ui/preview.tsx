import { useState } from 'react';
import { setPreviewDate, useApp } from '../data/store';
import { SectionHead, Sheet } from './components';
import { Icon } from './icons';
import { addDays, diffDays, fmtCN, fmtDot, type YMD } from '../lib/date';
import { gestationOf } from '../lib/derive';
import type { Profile } from '../data/db';

/**
 * 预览（演示）日期：把界面上的「今天」临时挪到别的日期，
 * 用来查看还没到的阶段——月子餐第 15 天、产后第 42 天、宝宝 6 个月……
 * 只改推算，不改数据；写记录仍落在真实日期上。
 */

interface Preset {
  key: string;
  label: string;
  ymd: YMD;
  hint?: string;
}

/** 演示基准日：已记录分娩就用分娩日，否则用预产期并按估算标注 */
function baseOf(profile: Profile, today: YMD): { ymd: YMD; estimated: boolean } {
  const g = gestationOf(profile, today);
  const birth = profile.birth && profile.birth.at ? profile.birth.at.slice(0, 10) : '';
  return { ymd: birth || g.edd, estimated: !birth };
}

function buildPresets(profile: Profile, today: YMD) {
  const b = baseOf(profile, today);
  const d = b.ymd;
  const tag = b.estimated ? '按预产期估算' : '分娩当天';
  /* 产后第 N 天按「分娩当天 = 第 1 天」计（与页面显示一致），所以是 d + N - 1；
     这样 42 天窗口的末日正好落在「产后第 42 天」。 */
  const p = function (n: number) {
    return addDays(d, n - 1);
  };
  const phase: Preset[] = [
    { key: 'd-7', label: b.estimated ? '预产期前 7 天' : '临产前 7 天', ymd: addDays(d, -7), hint: '待产包与入院' },
    { key: 'd0', label: b.estimated ? '预产期当天' : '分娩当天', ymd: d, hint: tag },
    { key: 'p3', label: '产后第 3 天', ymd: p(3), hint: '体重下降窗口' },
    { key: 'p7', label: '产后第 7 天', ymd: p(7), hint: '第一周' },
    { key: 'p14', label: '产后第 14 天', ymd: p(14), hint: '恶露转淡' },
    { key: 'm1', label: '宝宝满月', ymd: addDays(d, 30), hint: '月子餐第 5 周' },
    { key: 'p42', label: '产后第 42 天', ymd: p(42), hint: '产褥期结束' },
    { key: 'm3', label: '宝宝 3 个月', ymd: addDays(d, 90), hint: '抬头稳定' },
    { key: 'm6', label: '宝宝 6 个月', ymd: addDays(d, 180), hint: '辅食窗口' },
  ];
  return { base: b, phase: phase };
}

export function PreviewSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useApp();
  const [draft, setDraft] = useState<YMD>(s.previewDate || s.today);
  const sets = buildPresets(s.profile, s.today);

  function pick(ymd: YMD) {
    setPreviewDate(ymd === s.realToday ? null : ymd);
    setDraft(ymd);
    onClose();
  }

  function step(n: number) {
    const base = s.previewDate || s.today;
    const next = addDays(base, n);
    setPreviewDate(next === s.realToday ? null : next);
    setDraft(next);
  }

  return (
    <Sheet open={open} title="预览日期" onClose={onClose} tall>
      <div className="stack">
        <div className="note">
          <Icon name="info" />
          <span>
            只改变界面上的「今天」，用来提前看还没到的阶段。记录与档案不受影响；预览期间新记的一条仍落在真实今天{' '}
            <strong>{fmtDot(s.realToday)}</strong>。
          </span>
        </div>

        <div className="pv-grid">
          <button
            type="button"
            className={'pv-pick' + (s.previewDate === null ? ' pv-pick--on' : '')}
            onClick={() => pick(s.realToday)}
          >
            <span className="pv-pick__label">真实今天</span>
            <span className="pv-pick__date">{fmtDot(s.realToday)}</span>
            <span className="pv-pick__hint">{s.previewDate === null ? '当前' : '退出预览'}</span>
          </button>
          {sets.phase.map(function (p) {
            return (
              <button
                key={p.key}
                type="button"
                className={'pv-pick' + (s.previewDate === p.ymd ? ' pv-pick--on' : '')}
                onClick={() => pick(p.ymd)}
              >
                <span className="pv-pick__label">{p.label}</span>
                <span className="pv-pick__date">{fmtDot(p.ymd)}</span>
                {p.hint ? <span className="pv-pick__hint">{p.hint}</span> : null}
              </button>
            );
          })}
        </div>

        <div className="field">
          <span className="field__label">指定任意日期</span>
          <div className="hstack pv-daterow">
            <input className="input grow" type="date" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button
              className="btn btn--primary"
              type="button"
              onClick={() => {
                if (draft) pick(draft);
              }}
            >
              跳到这天
            </button>
          </div>
        </div>

        <div className="hstack">
          <button className="btn grow" type="button" onClick={() => step(-7)}>
            −7 天
          </button>
          <button className="btn grow" type="button" onClick={() => step(7)}>
            +7 天
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** 顶栏小入口：不依赖悬浮层命中，页面内容内的点击最可靠 */
export function PreviewChip() {
  const s = useApp();
  const [open, setOpen] = useState(false);
  const on = s.previewDate !== null;
  return (
    <>
      <button
        type="button"
        className={'iconbtn iconbtn--text' + (on ? ' iconbtn--on' : '')}
        onClick={() => setOpen(true)}
        aria-label={on ? '预览中 ' + fmtDot(s.today) + '，点击调整' : '预览日期'}
      >
        <Icon name="calendar" size={18} />
        <span className="iconbtn__text">{on ? fmtDot(s.today).slice(5) : '预览'}</span>
      </button>
      <PreviewSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** 「我的」页说明卡：不靠悬浮钮也能找到，并写清预览边界 */
export function PreviewCard() {
  const s = useApp();
  const [open, setOpen] = useState(false);
  const on = s.previewDate !== null;
  const n = diffDays(s.realToday, s.today);
  const shift = n === 0 ? '' : n > 0 ? '之后 ' + n + ' 天' : '之前 ' + -n + ' 天';
  const sets = buildPresets(s.profile, s.today);

  return (
    <div className="section">
      <SectionHead title="预览日期" sub="提前查看还没到的阶段，不改动任何记录" />
      <div className="card">
        <div className="hstack">
          <span className="row__icon">
            <Icon name="calendar" size={18} />
          </span>
          <div className="grow">
            <div className="row__title">
              {on ? '预览中：今天按 ' + fmtDot(s.today) + ' 推算' : '当前按真实今天 ' + fmtDot(s.realToday)}
            </div>
            <div className="row__sub">
              {on
                ? '真实今天 ' + fmtDot(s.realToday) + ' ' + fmtCN(s.realToday) + (shift ? ' · 相当于往后 ' + shift : '')
                : '月子餐第几天、产后第几天、宝宝月龄都按真实今天计算'}
            </div>
          </div>
          <span className={'badge badge--' + (on ? 'warn' : 'ok')}>{on ? '预览中' : '正常'}</span>
        </div>

        <div className="pv-quick">
          {[
            { key: 'p7', label: '产后第 7 天' },
            { key: 'p42', label: '产后第 42 天' },
            { key: 'm6', label: '宝宝 6 个月' },
          ].map(function (q) {
            const target = sets.phase.filter(function (p) {
              return p.key === q.key;
            })[0];
            return (
              <button key={q.key} className="chip" type="button" onClick={() => setPreviewDate(target.ymd)}>
                {q.label}
              </button>
            );
          })}
        </div>

        <div className="btnrow mt3">
          <button className="btn" type="button" onClick={() => setOpen(true)}>
            <Icon name="calendar" size={17} /> 选择预览日期
          </button>
          {on ? (
            <button className="btn btn--ghost" type="button" onClick={() => setPreviewDate(null)}>
              回到今天
            </button>
          ) : null}
        </div>

        <div className="note">
          <Icon name="info" />
          <span>预览只影响界面推算，不同步到手机、不写进备份；预览期间新增的记录仍按真实日期保存，不污染真实数据。</span>
        </div>
      </div>
      <PreviewSheet open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
