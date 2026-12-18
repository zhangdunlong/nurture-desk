import { useState } from 'react';
import { recentFirstFor, recentIdsFor, useApp } from '../data/store';
import { LAYOUT_GROUPS, LAYOUT_MODULES, moduleOf, type LayoutModule } from '../lib/layout/core';
import { applyRecent } from '../lib/layout/recent';
import { QUICK_META, type QuickKind } from '../lib/quick-record/core';
import { Icon } from '../ui/icons';
import { TopBar } from '../ui/components';
import { useLayout } from '../ui/layout-hook';
import { useQuickRecord } from '../ui/quick-record';

/**
 * 业务别名：标签字面以外的常用叫法（搜「产检」「胎动」「喂养」都能落到对应入口）。
 * 只扩展搜索命中，不改变模块 id / 路径 / 数量（45 项、11 分组）。
 */
const ALIAS: Record<string, string> = {
  log: '产检 产检日程 产检记录 孕期记录 体征 胎动 宫缩 体重 血压 血糖 花费 费用 用药 孕期',
  timeline: '事件 时间轴 记录 统一记录 待办 撤销',
  'birth-log': '产后记录 恶露 心情 情绪 体温 伤口 恢复',
  'birth-checkup': '42天复查 产后复查 复查 42 天',
  'birth-signals': '入院信号 临产 见红 破水',
  'nb-feed': '喂养 喂奶 母乳 奶粉 瓶喂 亲喂 喝奶 吃奶 这一餐',
  'nb-sleep': '睡眠 睡觉 哄睡 夜醒 小睡',
  'nb-diaper': '尿便 换尿布 小便 大便 胎便 纸尿裤',
  'nb-growth': '宝宝体重 体重 黄疸 身长 头围 生长 称重',
  growth: '成长 发育 月龄 阶段 里程碑 疫苗 辅食',
  'growth-chart': '生长曲线 体重 身长 头围',
  'growth-vac': '疫苗 接种 预防针',
  'growth-food': '辅食 添加辅食 米粉',
  'growth-mile': '发育标志 里程碑 抬头 翻身 爬',
  meal: '月子餐 坐月子 吃什么 餐单 食谱',
  pick: '待产包 囤货 选品 采购 清单 买什么',
  story: '睡前故事 胎教 讲故事 绘本',
  name: '取名 起名 八字 名字',
  coop: '协作 另一半 邀请码 共用 家人',
  redflags: '红线 就医 危险信号 急诊',
  'nb-red': '新生儿红线 就医 危险信号',
};

/** 结果标明对象与阶段：跨阶段重名（如「体重」= 孕期妈妈体重 / 宝宝体重）不混淆。 */
function scopeOf(id: string): string {
  if (id === 'log') return '孕期 · 妈妈';
  if (id.indexOf('birth') === 0) return '产褥期 · 妈妈';
  if (id === 'nb' || id.indexOf('nb-') === 0) return '宝宝';
  if (id.indexOf('growth') === 0) return '婴儿期 · 宝宝';
  if (id === 'meal') return '产褥期 · 月子';
  if (id === 'story') return '睡前 · 宝宝';
  if (id === 'pick') return '孕期 · 准备';
  if (id === 'name') return '民俗 · 取名';
  if (id === 'coop') return '账号 · 家庭';
  if (id === 'timeline') return '记录 · 全阶段';
  if (id === 'redflags') return '全阶段 · 安全';
  return '通用';
}

/**
 * 功能中心（/func）：底栏「功能」的落地页，也是全部入口的兜底页。
 *
 * 为什么单独做一页而不是继续只靠首页的「全部功能」弹层：
 *  - 底栏默认四格后，「功能」是主栏目之一，得有可停留、可搜索、可回看的完整页面；
 *  - 隐藏某些入口不影响这里：被收起的入口仍列出来（虚线标「已隐藏」），随时能点回去；
 *  - 分组顺序、组内顺序、显隐都读同一份布局视图，和侧栏 / 配置页始终同口径。
 */
export function FuncCenter({ go }: { go: (path: string) => void }) {
  const view = useLayout();
  const s = useApp();
  const qr = useQuickRecord();
  const [q, setQ] = useState('');
  const recentIds = recentIdsFor(s);
  const recentOn = recentFirstFor(s);
  const query = q.trim().toLowerCase();
  const searching = query !== '';

  const recentItems: LayoutModule[] = [];
  recentIds.forEach(function (id) {
    const m = moduleOf(id);
    if (m) recentItems.push(m);
  });

  function matches(m: LayoutModule, groupTitle: string): boolean {
    if (!searching) return true;
    const hay = (
      m.label +
      ' ' +
      (m.homeLabel || '') +
      ' ' +
      groupTitle +
      ' ' +
      (ALIAS[m.id] || '')
    ).toLowerCase();
    return hay.indexOf(query) >= 0;
  }

  /* 搜索时直接记录：标签/标题命中的快捷面板项（沿用同一套面板与校验）。 */
  const quickHits: QuickKind[] = searching
    ? (Object.keys(QUICK_META) as QuickKind[]).filter(function (k) {
        const m = QUICK_META[k];
        return (m.label + ' ' + m.title).toLowerCase().indexOf(query) >= 0;
      })
    : [];

  let matchCount = 0;
  const groups = view.groupOrder
    .map(function (gk) {
      return LAYOUT_GROUPS.filter(function (g) {
        return g.key === gk;
      })[0];
    })
    .filter(function (g): g is { key: typeof view.groupOrder[number]; title: string } {
      return Boolean(g);
    })
    .map(function (g) {
      const list = LAYOUT_MODULES.filter(function (m) {
        return m.group === g.key;
      });
      const arranged = applyRecent(view.arrange(list, true), recentIds, recentOn && !searching);
      const hit = arranged.filter(function (m) {
        return matches(m, g.title);
      });
      matchCount += hit.length;
      return { key: g.key, title: g.title, items: hit };
    })
    .filter(function (g) {
      return g.items.length > 0;
    });

  return (
    <div className="page page--func" data-func-center="1">
      <TopBar eyebrow="全部入口" title="功能中心" />
      <div className="func-head">
        <div className="func-head__text">
          全部工具与阶段模块按分组列在这里；被收起的入口仍可从这里进入。想换底部导航的内容和位置，去
          <button type="button" className="func-head__link" data-func-to-me="1" onClick={() => go('/me')}>
            我的 → 界面与入口
          </button>
          里配置。
        </div>
        <div className="layout-search func-head__search">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="layout-search__input"
            placeholder="搜索功能，如「喂养」「故事」「产检」"
            aria-label="搜索功能"
            data-func-search="1"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {q ? (
            <button
              type="button"
              className="layout-search__clear"
              aria-label="清空搜索"
              data-func-search-clear="1"
              onClick={() => setQ('')}
            >
              ×
            </button>
          ) : null}
        </div>
        <div className="func-head__count" data-func-count={searching ? 'match' : 'all'}>
          {searching ? '匹配 ' + matchCount + ' 项' : '共 ' + LAYOUT_MODULES.length + ' 项'}
        </div>
      </div>

      <div className="layout-all func-all">
        {searching && quickHits.length ? (
          <div className="layout-all__group layout-all__group--quick" data-func-quick-group="1">
            <div className="layout-all__title">直接记录</div>
            <div className="layout-all__grid">
              {quickHits.map(function (k) {
                const m = QUICK_META[k];
                return (
                  <button
                    key={'quick-' + k}
                    type="button"
                    className="layout-all__item layout-all__item--quick"
                    data-func-quick={k}
                    onClick={() => qr.open(k)}
                  >
                    <Icon name={m.icon} size={16} />
                    <span>{m.title}</span>
                    <span className="layout-all__scope">{m.intro.split(' · ')[0]}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {!searching && recentItems.length ? (
          <div className="layout-all__group layout-all__group--recent" data-recent-group="1">
            <div className="layout-all__title">最近使用</div>
            <div className="layout-all__grid">
              {recentItems.map(function (m) {
                return (
                  <button
                    key={'recent-' + m.id}
                    type="button"
                    className="layout-recent__item"
                    data-recent-id={m.id}
                    onClick={() => go(m.path)}
                  >
                    <Icon name={m.icon} size={16} />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {groups.map(function (g) {
          return (
            <div className="layout-all__group" key={g.key} data-all-group={g.key}>
              <div className="layout-all__title">{g.title}</div>
              <div className="layout-all__grid">
                {g.items.map(function (m) {
                  const on = view.show(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={'layout-all__item' + (on ? '' : ' layout-all__item--off')}
                      data-all-id={m.id}
                      onClick={() => go(m.path)}
                    >
                      <Icon name={m.icon} size={16} />
                      <span>{m.label}</span>
                      {searching ? <span className="layout-all__scope">{scopeOf(m.id)}</span> : null}
                      {on ? null : <span className="layout-all__tag">已隐藏</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        {searching && matchCount === 0 && !quickHits.length ? (
          <div className="layout-empty" data-func-empty="1">
            没有找到和「{q.trim()}」有关的功能，换个词试试，或清空搜索。
          </div>
        ) : null}
      </div>
    </div>
  );
}
