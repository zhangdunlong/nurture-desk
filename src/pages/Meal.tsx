import { useMemo, useState } from 'react';
import { addEvent, eventsOf, useApp } from '../data/store';
import { addDays, fmtDot } from '../lib/date';
import { Disclaimer, EvidenceBadge, MEAL_TABS, SectionHead, Sheet, SourceChip, SubTabs, TopBar } from '../ui/components';
import { Icon } from '../ui/icons';
import {
  AVOID_LABEL,
  DAILY_TARGET,
  MEAL_REDLINES,
  MOTHER_RED_FLAGS,
  PHASES,
  SLOTS,
  allDishes,
  parseIng,
  phaseMeta,
  type AvoidTag,
  type Dish,
  type Slot,
} from '../lib/meal/data';
import {
  dayOf,
  DEFAULT_PARAMS,
  doneSlotsOf,
  fmtQty,
  generatePlan,
  groupBySlot,
  normalizeParams,
  planOfDay,
  shoppingList,
  type Condition,
  type MealParams,
} from '../lib/meal/plan';
import { recipeOf } from '../lib/meal/recipe';

const AVOID_ORDER: AvoidTag[] = ['seafood', 'egg', 'milk', 'nuts', 'gluten', 'soy', 'pork', 'beef', 'chicken', 'offal'];
const COND_LABEL: { key: Condition; label: string }[] = [
  { key: 'gdm', label: '妊娠糖尿病史' },
  { key: 'anemia', label: '贫血' },
  { key: 'hypertension', label: '血压偏高' },
  { key: 'vegetarian', label: '素食' },
];

/** 最新一次保存的计划参数 */
function useParams(): MealParams | null {
  const s = useApp();
  return useMemo(
    function () {
      const rows = s.events.filter(function (e) {
        return e.type === 'meal_plan' && !e.deletedAt;
      });
      if (!rows.length) return null;
      let best = rows[0];
      for (let i = 1; i < rows.length; i++) {
        if ((rows[i].updatedAt || '') > (best.updatedAt || '')) best = rows[i];
      }
      return normalizeParams(best.payload as unknown as MealParams);
    },
    [s.events]
  );
}

function useDone(): Record<string, boolean> {
  const s = useApp();
  return useMemo(
    function () {
      const map: Record<string, boolean> = {};
      const rows = eventsOf('meal_done');
      const sorted = rows.slice().sort(function (a, b) {
        return (a.updatedAt || '') < (b.updatedAt || '') ? -1 : 1;
      });
      for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i].payload as { day?: number; slot?: string; on?: boolean };
        if (typeof p.day === 'number' && p.slot) map[p.day + ':' + p.slot] = Boolean(p.on);
      }
      return map;
    },
    [s.events]
  );
}

async function mark(day: number, slot: string, on: boolean): Promise<void> {
  await addEvent('meal_done', { day: day, slot: slot, on: on });
}

/** 菜谱详情页路由：#/meal/dish?id=xxx&day=3&slot=breakfast */
function dishPath(d: Dish, day: number, slot: Slot | string): string {
  return '/meal/dish?id=' + encodeURIComponent(d.id) + '&day=' + day + '&slot=' + slot;
}

function openDish(d: Dish, day: number, slot: Slot | string): void {
  window.location.hash = dishPath(d, day, slot);
}

/* ---------------- 参数表单 ---------------- */

function ParamForm({ initial, onSave }: { initial: MealParams; onSave: (p: MealParams) => void }) {
  const s = useApp();
  const [startDate, setStartDate] = useState(
    initial.startDate ? initial.startDate : s.profile.lmp ? addDays(s.profile.lmp, 280) : s.today
  );
  const [delivery, setDelivery] = useState<'vaginal' | 'csection'>(initial.delivery);
  const [days, setDays] = useState(initial.days);
  const [avoid, setAvoid] = useState<AvoidTag[]>(initial.avoid);
  const [conditions, setConditions] = useState<Condition[]>(initial.conditions);

  function toggleAvoid(v: AvoidTag) {
    setAvoid(function (cur) {
      return cur.indexOf(v) >= 0
        ? cur.filter(function (x) {
            return x !== v;
          })
        : cur.concat([v]);
    });
  }
  function toggleCond(v: Condition) {
    setConditions(function (cur) {
      return cur.indexOf(v) >= 0
        ? cur.filter(function (x) {
            return x !== v;
          })
        : cur.concat([v]);
    });
  }

  return (
    <div className="stack">
      <div className="field">
        <label className="field__label" htmlFor="meal-start-date">分娩日（未分娩可填预产期，按「预计」展示）</label>
        <input id="meal-start-date" className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </div>
      <div className="field">
        <div className="field__label">分娩方式</div>
        <div className="seg">
          <button
            type="button"
            className={'seg__btn' + (delivery === 'vaginal' ? ' seg__btn--on' : '')}
            onClick={() => setDelivery('vaginal')}
          >
            顺产
          </button>
          <button
            type="button"
            className={'seg__btn' + (delivery === 'csection' ? ' seg__btn--on' : '')}
            onClick={() => setDelivery('csection')}
          >
            剖宫产
          </button>
        </div>
      </div>
      <div className="field">
        <div className="field__label">计划长度</div>
        <div className="seg">
          <button type="button" className={'seg__btn' + (days === 21 ? ' seg__btn--on' : '')} onClick={() => setDays(21)}>
            21 天
          </button>
          <button type="button" className={'seg__btn' + (days === 42 ? ' seg__btn--on' : '')} onClick={() => setDays(42)}>
            42 天
          </button>
        </div>
      </div>
      <div className="field">
        <div className="field__label">忌口（过敏 / 宗教 / 不吃）</div>
        <div className="chips chips--wrap">
          {AVOID_ORDER.map(function (a) {
            return (
              <button
                key={a}
                type="button"
                className={'chip' + (avoid.indexOf(a) >= 0 ? ' chip--on' : '')}
                onClick={() => toggleAvoid(a)}
              >
                {AVOID_LABEL[a]}
              </button>
            );
          })}
        </div>
      </div>
      <div className="field">
        <div className="field__label">特殊情况</div>
        <div className="chips chips--wrap">
          {COND_LABEL.map(function (c) {
            return (
              <button
                key={c.key}
                type="button"
                className={'chip' + (conditions.indexOf(c.key) >= 0 ? ' chip--on' : '')}
                onClick={() => toggleCond(c.key)}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      </div>
      <button
        className="btn btn--primary btn--block"
        type="button"
        onClick={() => onSave({ startDate: startDate, days: days, delivery: delivery, avoid: avoid, conditions: conditions, seed: 7 })}
      >
        生成月子餐计划
      </button>
      <div className="note">
        <Icon name="info" />
        <span>忌口与特殊情况只影响菜式筛选，不做疾病治疗建议；有基础病请以营养门诊方案为准。</span>
      </div>
    </div>
  );
}

/* ---------------- 今日 ---------------- */

export function MealToday({ go }: { go: (p: string) => void }) {
  const s = useApp();
  const params = useParams();
  const done = useDone();
  const [open, setOpen] = useState(false);

  const plan = useMemo(function () {
    return params && params.startDate ? generatePlan(params) : [];
  }, [params]);

  const day = params ? dayOf(params.startDate, s.today) : 0;
  const today = planOfDay(plan, day);
  const preview = params ? params.startDate > s.today : false;

  if (!params || !params.startDate) {
    return (
      <div className="page">
        <TopBar eyebrow="月子餐 · 产褥期膳食" title="先定一份计划" />
        <div className="card">
          <SectionHead title="三步生成 42 天月子餐" sub="阶段划分依据《中国居民膳食指南(2022)》哺乳期妇女膳食指南" />
          <ParamForm
            initial={DEFAULT_PARAMS}
            onSave={function (p) {
              void addEvent('meal_plan', p as unknown as Record<string, unknown>);
            }}
          />
        </div>
        <Disclaimer />
      </div>
    );
  }

  const groups = today ? groupBySlot(today.items) : [];
  const doneCount = today ? doneSlotsOf(day, today.items, done) : 0;

  return (
    <div className="page">
      <SubTabs items={MEAL_TABS} label="月子餐导航" />
      <TopBar
        eyebrow={preview ? '月子餐 · 预演' : '月子餐 · 产褥期膳食'}
        title={
          preview ? '预产期后的月子餐' : day > 0 ? '计划第 ' + day + ' 天' : day === 0 ? '计划还没开始' : '月子期已结束'
        }
        action="设置"
        icon="settings"
        onAction={() => setOpen(true)}
      />

      {today ? (
        <>
          <div className="card meal-hero">
            <div className="meal-hero__row">
              <div>
                <div className="meal-hero__phase">{today.phaseName}</div>
                <div className="meal-hero__goal">{today.phaseGoal}</div>
              </div>
              <div className="meal-hero__count">
                <span className="meal-hero__num">{doneCount}</span>
                <span className="meal-hero__den">/{groups.length} 餐</span>
              </div>
            </div>
            <div className="meal-hero__meta">
              <span>{fmtDot(today.date)}</span>
              <span>食材 {today.distinct} 种 / 目标 ≥{DAILY_TARGET.distinctFoods}</span>
            </div>
          </div>

          {today.transitional ? (
            <div className="note note--danger">
              <Icon name="alert" />
              <span>剖宫产术后过渡期：先流质、再半流质，排气后转普通月子餐；术后 24 小时起应在医护指导下尽早下床活动。</span>
            </div>
          ) : null}

          <div className="section">
            <SectionHead
              title="今日六餐"
              sub={'共 ' + today.items.length + ' 道菜，点菜名看做法与用量'}
              action="采购清单"
              onAction={() => go('/meal/list')}
            />
            {groups.map(function (g) {
              const isDone = Boolean(done[day + ':' + g.slot]);
              return (
                <div className="meal-group" key={g.slot}>
                  <div className="meal-group__head">
                    <span className="meal-group__name">
                      {g.label}
                      <em>{g.time}</em>
                      <i>{g.items.length} 道</i>
                    </span>
                    <button
                      className={'meal-row__check meal-group__check' + (isDone ? ' meal-row__check--on' : '')}
                      type="button"
                      aria-label={isDone ? '取消' + g.label + '打卡' : g.label + '吃完了，打卡'}
                      onClick={() => void mark(day, g.slot, !isDone)}
                    >
                      {isDone ? <Icon name="check" size={15} /> : null}
                    </button>
                  </div>
                  <div className="rows meal-rows">
                    {g.items.map(function (it) {
                      return (
                        <div
                          className={'meal-row meal-row--dish' + (isDone ? ' meal-row--done' : '')}
                          key={it.slot + it.dish.id}
                        >
                          <button
                            className="meal-row__body meal-row__body--btn"
                            type="button"
                            onClick={() => openDish(it.dish, day, it.slot)}
                            aria-label={'看' + it.dish.name + '的做法'}
                          >
                            <span className="meal-row__head">
                              <span className="meal-row__dish">{it.dish.name}</span>
                              <EvidenceBadge evidence={it.dish.evidence} />
                            </span>
                            <span className="meal-row__why">{it.dish.why}</span>
                            {it.dish.note ? <span className="meal-row__note">{it.dish.note}</span> : null}
                            <span className="meal-row__go">
                              看做法与用量
                              <Icon name="chevron" size={13} />
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="section">
            <SectionHead title="每日结构目标" sub="口径来自膳食指南，非自拟" />
            <div className="tiles">
              <div className="tile">
                <div className="tile__label">食物种类</div>
                <div className="tile__value">
                  {today.distinct}
                  <span className="tile__unit">种</span>
                </div>
              </div>
              <div className="tile">
                <div className="tile__label">蔬菜 g</div>
                <div className="tile__value" style={{ fontSize: 15 }}>
                  {DAILY_TARGET.vegG}
                </div>
              </div>
              <div className="tile">
                <div className="tile__label">奶 ml</div>
                <div className="tile__value" style={{ fontSize: 15 }}>
                  {DAILY_TARGET.milkMl}
                </div>
              </div>
            </div>
            <div className="note">
              <Icon name="info" />
              <span>
                饮水约 {DAILY_TARGET.waterMl} ml（含汤水）；盐 ≤{DAILY_TARGET.saltG} g，油 {DAILY_TARGET.oilG} g。哺乳期忌烟酒、限制浓茶与咖啡。
              </span>
            </div>
          </div>

          <div className="section">
            <SectionHead title="这几件事别做" action="全部依据" onAction={() => go('/meal/know')} />
            <div className="redcard">
              <div className="redcard__head">
                <Icon name="alert" />
                月子餐红线
              </div>
              <div className="redcard__list">
                {MEAL_REDLINES.slice(0, 3).map(function (r, i) {
                  return (
                    <div className="redcard__item" key={r.id}>
                      <span className="redcard__idx">{i + 1}</span>
                      <span>{r.title}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="card">
          <div className="empty">
            {day === 0 ? '计划尚未开始（分娩日 ' + fmtDot(params.startDate) + '）' : '42 天计划已结束，可在设置中重开一份'}
          </div>
        </div>
      )}

      <Disclaimer />

      <Sheet open={open} title="月子餐设置" onClose={() => setOpen(false)}>
        <ParamForm
          initial={params}
          onSave={function (p) {
            void addEvent('meal_plan', p as unknown as Record<string, unknown>);
            setOpen(false);
          }}
        />
      </Sheet>
    </div>
  );
}

/* ---------------- 全期计划 ---------------- */

export function MealPlan() {
  const s = useApp();
  const params = useParams();
  const done = useDone();
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState(false);

  const plan = useMemo(function () {
    return params && params.startDate ? generatePlan(params) : [];
  }, [params]);

  const day = params ? dayOf(params.startDate, s.today) : 0;
  const current = sel || day;
  const picked = planOfDay(plan, current);

  if (!params || !params.startDate) {
    return (
      <div className="page">
        <TopBar eyebrow="月子餐 · 计划" title="还没有计划" />
        <div className="card">
          <ParamForm
            initial={DEFAULT_PARAMS}
            onSave={function (p) {
              void addEvent('meal_plan', p as unknown as Record<string, unknown>);
            }}
          />
        </div>
        <Disclaimer />
      </div>
    );
  }

  return (
    <div className="page">
      <SubTabs items={MEAL_TABS} label="月子餐导航" />
      <TopBar eyebrow="月子餐 · 计划" title={params.days + ' 天全期'} action="设置" icon="settings" onAction={() => setOpen(true)} />

      <div className="chips">
        {PHASES.map(function (p) {
          return (
            <span className="chip chip--on" key={p.phase}>
              {p.name} D{p.from}–D{p.to}
            </span>
          );
        })}
      </div>

      <div className="card">
        <div className="meal-grid">
          {plan.map(function (d) {
            const n = doneSlotsOf(d.day, d.items, done);
            const on = current === d.day;
            return (
              <button
                key={d.day}
                type="button"
                className={'meal-cell meal-cell--p' + d.phase + (on ? ' meal-cell--on' : '')}
                onClick={() => setSel(d.day)}
                aria-label={'第 ' + d.day + ' 天'}
              >
                <span className="meal-cell__d">{d.day}</span>
                <span className="meal-cell__dot">{n ? n : '·'}</span>
              </button>
            );
          })}
        </div>
        <div className="meal-grid__legend">数字为当日已打卡餐数；底色区分三个阶段。</div>
      </div>

      {picked ? (
        <div className="section">
          <SectionHead title={'第 ' + picked.day + ' 天 · ' + fmtDot(picked.date)} sub={picked.phaseName + '：' + picked.phaseGoal} />
          {groupBySlot(picked.items).map(function (g) {
            return (
              <div className="meal-group" key={g.slot}>
                <div className="meal-group__head">
                  <span className="meal-group__name">
                    {g.label}
                    <em>{g.time}</em>
                    <i>{g.items.length} 道</i>
                  </span>
                </div>
                <div className="rows meal-rows">
                  {g.items.map(function (it) {
                    return (
                      <div className="meal-row meal-row--plain" key={it.slot + it.dish.id}>
                        <button
                          className="meal-row__body meal-row__body--btn"
                          type="button"
                          onClick={() => openDish(it.dish, picked.day, it.slot)}
                          aria-label={'看' + it.dish.name + '的做法'}
                        >
                          <span className="meal-row__head">
                            <span className="meal-row__dish">{it.dish.name}</span>
                            <EvidenceBadge evidence={it.dish.evidence} />
                          </span>
                          <span className="meal-row__why">{it.dish.why}</span>
                          <span className="meal-row__go">
                            看做法与用量
                            <Icon name="chevron" size={13} />
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <Disclaimer />

      <Sheet open={open} title="月子餐设置" onClose={() => setOpen(false)}>
        <ParamForm
          initial={params}
          onSave={function (p) {
            void addEvent('meal_plan', p as unknown as Record<string, unknown>);
            setOpen(false);
          }}
        />
      </Sheet>
    </div>
  );
}

/* ---------------- 采购清单 ---------------- */

export function MealShopping() {
  const params = useParams();
  const [week, setWeek] = useState(1);
  const [persons, setPersons] = useState(1);
  const weeks = useMemo(
    function () {
      return params && params.startDate ? shoppingList(generatePlan(params), persons) : [];
    },
    [params, persons]
  );

  if (!weeks.length) {
    return (
      <div className="page">
        <TopBar eyebrow="月子餐 · 采购" title="先定计划" />
        <div className="card">
          <div className="empty">生成月子餐计划后，这里会按周汇总食材与用量。</div>
        </div>
        <Disclaimer />
      </div>
    );
  }

  const cur = weeks.filter(function (w) {
    return w.week === week;
  })[0] || weeks[0];
  const totalRows = cur.groups.reduce(function (n, g) {
    return n + g.rows.length;
  }, 0);
  const rounded = cur.groups.reduce(function (n, g) {
    return (
      n +
      g.rows.filter(function (r) {
        return r.buy > r.qty;
      }).length
    );
  }, 0);

  return (
    <div className="page">
      <SubTabs items={MEAL_TABS} label="月子餐导航" />
      <TopBar eyebrow="月子餐 · 采购" title="按周买菜" />

      <div className="chips">
        {weeks.map(function (w) {
          return (
            <button
              key={w.week}
              type="button"
              className={'chip' + (w.week === cur.week ? ' chip--on' : '')}
              onClick={() => setWeek(w.week)}
            >
              第 {w.week} 周
            </button>
          );
        })}
      </div>

      <div className="card buy-head">
        <div className="buy-head__row">
          <div>
            <div className="buy-head__week">
              第 {cur.week} 周
              <span className="buy-head__count">{totalRows} 种食材</span>
            </div>
            <div className="buy-head__date">
              {fmtDot(cur.from)} – {fmtDot(cur.to)}
            </div>
          </div>
          <div className="seg buy-head__ppl">
            <button
              type="button"
              className={'seg__btn' + (persons === 1 ? ' seg__btn--on' : '')}
              onClick={() => setPersons(1)}
            >
              1 人份
            </button>
            <button
              type="button"
              className={'seg__btn' + (persons === 2 ? ' seg__btn--on' : '')}
              onClick={() => setPersons(2)}
            >
              2 人份
            </button>
          </div>
        </div>
      </div>

      {cur.groups.map(function (g) {
        return (
          <div className="section" key={g.cat}>
            <SectionHead title={g.label} sub={g.rows.length + ' 项'} />
            <div className="card card--flush">
              {g.rows.map(function (r) {
                return (
                  <div className="buy-row" key={r.name}>
                    <span className="buy-row__main">
                      <span className="buy-row__name">{r.name}</span>
                      <span className="buy-row__times">本周用在 {r.times} 道菜里</span>
                    </span>
                    <span className="buy-row__qty">
                      <span className="buy-row__need">{fmtQty(r.qty, r.unit)}</span>
                      <span className="buy-row__buy">
                        {/* 凑整后和实际用量相同就写「按用量买」：
                            写成「按需买」会被读成「你自己看着买」，反而是最不明确的一句。 */}
                        {r.buy > r.qty ? '买 ' + fmtQty(r.buy, r.unit) : '按用量买'}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      <div className="note">
        <Icon name="info" />
        <span>
          左为准用量、右为建议采购量：{rounded} 项按常见包装向上取整（克取整到 10/50/100 g，奶类取整到 250 ml），
          多出来的部分留着做加餐或家人一起吃。绿叶子菜按 2–3 天一次少量买，别一次囤一周。
        </span>
      </div>
      <div className="note">
        <Icon name="info" />
        <span>用量按「一人份」菜谱推算；家里同吃就切到 2 人份。采购量只是估算，实际按家里存货和包装规格调整。</span>
      </div>
      <Disclaimer />
    </div>
  );
}

/* ---------------- 菜谱（分步做法） ---------------- */

interface DishQuery {
  id: string;
  day: number;
  slot: string;
}

function readDishQuery(): DishQuery {
  const hash = window.location.hash.replace(/^#/, '');
  const at = hash.indexOf('?');
  const out: DishQuery = { id: '', day: 0, slot: '' };
  if (at < 0) return out;
  const q = hash.slice(at + 1).split('&');
  for (let i = 0; i < q.length; i++) {
    const kv = q[i].split('=');
    const k = decodeURIComponent(kv[0] || '');
    const v = decodeURIComponent(kv[1] || '');
    if (k === 'id') out.id = v;
    else if (k === 'day') out.day = Number(v) || 0;
    else if (k === 'slot') out.slot = v;
  }
  return out;
}

export function MealDish() {
  const q = useMemo(function () {
    return readDishQuery();
  }, [window.location.hash]);
  const [persons, setPersons] = useState(1);

  const dish = useMemo(
    function () {
      const list = allDishes();
      for (let i = 0; i < list.length; i++) if (list[i].id === q.id) return list[i];
      return null;
    },
    [q.id]
  );

  if (!dish) {
    return (
      <div className="page">
        <TopBar eyebrow="月子餐 · 菜谱" title="没找到这道菜" />
        <div className="card">
          <div className="empty">链接可能过期了，回「今日月子餐」重新点一次。</div>
          <button className="btn btn--primary btn--block mt3" type="button" onClick={() => (window.location.hash = '/meal')}>
            回到今日月子餐
          </button>
        </div>
        <Disclaimer />
      </div>
    );
  }

  const r = recipeOf(dish);
  const slotMeta = SLOTS.filter(function (x) {
    return x.slot === q.slot;
  })[0];
  const scale = function (n: number) {
    return Math.round(n * persons * 10) / 10;
  };

  return (
    <div className="page">
      <TopBar
        eyebrow={
          (q.day ? '第 ' + q.day + ' 天 · ' : '') +
          (slotMeta ? slotMeta.label + ' ' + slotMeta.time : '菜谱') +
          ' · ' +
          (q.day ? phaseMeta(q.day).name : '产褥期')
        }
        title={dish.name}
      />

      <div className="card rc-hero">
        <div className="rc-hero__why">{dish.why}</div>
        <div className="rc-hero__meta">
          <span>{r.level}</span>
          <span>约 {r.totalMin} 分钟</span>
          <span>{persons} 人份</span>
          <EvidenceBadge evidence={dish.evidence} />
        </div>
        {dish.note ? <div className="rc-hero__note">{dish.note}</div> : null}
      </div>

      <div className="section">
        <SectionHead
          title="备料"
          sub="用量为一人份，按人数切换"
          action={persons === 1 ? '切成 2 人份' : '切回 1 人份'}
          onAction={() => setPersons(persons === 1 ? 2 : 1)}
        />
        <div className="card card--flush">
          {dish.ing.map(function (raw) {
            const i = parseIng(raw);
            return (
              <div className="rc-ing" key={i.n}>
                <span className="rc-ing__name">{i.n}</span>
                <span className="rc-ing__qty">{fmtQty(scale(i.q), i.u)}</span>
              </div>
            );
          })}
          <div className="rc-ing rc-ing--season">
            <span className="rc-ing__name">油 / 盐</span>
            <span className="rc-ing__qty">油约 5 g · 盐 ≤1 g</span>
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="做法" sub={'共 ' + r.steps.length + ' 步 · 家常通行做法，非指南条文'} />
        <ol className="rc-steps">
          {r.steps.map(function (s, i) {
            return (
              <li className="rc-step" key={i}>
                <span className="rc-step__no">{i + 1}</span>
                <div className="rc-step__body">
                  <div className="rc-step__head">
                    <span className="rc-step__h">{s.h}</span>
                    {s.min ? <span className="rc-step__min">约 {s.min} 分钟</span> : null}
                  </div>
                  <div className="rc-step__b">{s.b}</div>
                  {s.tip ? <div className="rc-step__tip">{s.tip}</div> : null}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="section">
        <SectionHead title="关键点" sub="做砸基本都砸在这几条" />
        <div className="card">
          <ul className="rc-keys">
            {r.keys.map(function (k, i) {
              return <li key={i}>{k}</li>;
            })}
          </ul>
        </div>
      </div>

      <div className="section">
        <div className="stack">
          <button
            className="btn btn--primary btn--block"
            type="button"
            onClick={async () => {
              if (q.day && q.slot) await mark(q.day, q.slot, true);
              window.location.hash = '/meal';
            }}
          >
            这餐做好了，打卡并返回
          </button>
          <button className="btn btn--block" type="button" onClick={() => (window.location.hash = '/meal/plan')}>
            看看同一天其它几餐
          </button>
        </div>
      </div>

      <div className="note">
        <Icon name="info" />
        <span>
          做法是家常通行参考，火候与时间按自家灶具调整；涉及食品安全的地方（豆浆煮沸、蛋要全熟、贝类彻底加热、
          猪肝去血水）不建议省略。营养不良与伤口愈合问题请找营养门诊与产科医生。
        </span>
      </div>
      <Disclaimer />
    </div>
  );
}

/* ---------------- 依据与红线 ---------------- */

const CORE = [
  '产褥期食物多样不过量，坚持整个哺乳期营养均衡。',
  '适量增加富含优质蛋白质及维生素 A 的动物性食物和海产品，选用碘盐，合理补充维生素 D。',
  '家庭支持，愉悦心情，充足睡眠，坚持母乳喂养。',
  '增加身体活动，促进产后恢复健康体重。',
  '多喝汤和水，限制浓茶和咖啡，忌烟酒。',
];

export function MealKnow() {
  return (
    <div className="page">
      <SubTabs items={MEAL_TABS} label="月子餐导航" />
      <TopBar eyebrow="月子餐 · 依据" title="为什么这样吃" />

      <div className="card">
        <div className="kcard__top">
          <div className="kcard__title">哺乳期膳食五条核心推荐</div>
          <EvidenceBadge evidence="guideline" />
        </div>
        <ol className="meal-list">
          {CORE.map(function (c, i) {
            return <li key={i}>{c}</li>;
          })}
        </ol>
        <div className="kcard__foot">
          <SourceChip
            sourceId="CNS-LACT-2022"
            locator="哺乳期妇女膳食指南·核心推荐"
            reviewedAt="2026-12-06"
            label="数据从哪来"
          />
        </div>
      </div>

      <div className="section">
        <SectionHead title="六条红线" sub="这些做法不做，不是口味问题" />
        <div className="stack">
          {MEAL_REDLINES.map(function (r) {
            return (
              <div className="card" key={r.id}>
                <div className="kcard__top">
                  <div className="kcard__title">{r.title}</div>
                  <EvidenceBadge evidence={r.evidence} />
                </div>
                <div className="kcard__body">
                  <p>{r.body}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="产妇就医红线" sub="出现即就诊，不要在家观察" />
        <div className="redcard">
          <div className="redcard__head">
            <Icon name="alert" />
            立即就医信号
          </div>
          <div className="redcard__list">
            {MOTHER_RED_FLAGS.map(function (r, i) {
              return (
                <div className="redcard__item" key={r.id}>
                  <span className="redcard__idx">{i + 1}</span>
                  <span>
                    {r.label}
                    <em className="meal-action">{r.action}</em>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="每日食物量参考" sub="《中国居民膳食指南(2022)》口径" />
        <div className="card">
          <div className="rows meal-rows">
            <div className="row">
              <span className="row__body">
                <span className="row__title">食物种类</span>
              </span>
              <span className="row__trail">≥{DAILY_TARGET.distinctFoods} 种/天</span>
            </div>
            <div className="row">
              <span className="row__body">
                <span className="row__title">蔬菜</span>
              </span>
              <span className="row__trail">{DAILY_TARGET.vegG} g</span>
            </div>
            <div className="row">
              <span className="row__body">
                <span className="row__title">水果</span>
              </span>
              <span className="row__trail">{DAILY_TARGET.fruitG} g</span>
            </div>
            <div className="row">
              <span className="row__body">
                <span className="row__title">鱼禽蛋瘦肉</span>
              </span>
              <span className="row__trail">{DAILY_TARGET.animalG} g</span>
            </div>
            <div className="row">
              <span className="row__body">
                <span className="row__title">奶类</span>
              </span>
              <span className="row__trail">{DAILY_TARGET.milkMl} ml</span>
            </div>
            <div className="row">
              <span className="row__body">
                <span className="row__title">盐 / 油</span>
              </span>
              <span className="row__trail">
                ≤{DAILY_TARGET.saltG} g / {DAILY_TARGET.oilG} g
              </span>
            </div>
          </div>
          <div className="kcard__foot">
            <SourceChip sourceId="CNS-DG-2022" locator="平衡膳食八准则·核心推荐" reviewedAt="2026-12-06" />
          </div>
        </div>
      </div>

      <div className="note">
        <Icon name="info" />
        <span>菜式本身多为民间通行做法，标「民俗参考」；阶段划分与营养结构标「指南推荐」。数值区间以指南原文为准，不做个体化处方。</span>
      </div>
      <Disclaimer />
    </div>
  );
}
