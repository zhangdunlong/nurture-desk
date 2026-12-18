/**
 * 入口布局配置（阶段默认 → 角色模板 → 家庭布局 → 个人偏好）。
 *
 * 为什么要单独抽一层纯函数：
 *  - 首页「更多功能」和桌面侧栏各自硬编码了十几项入口，哪一项该按阶段先露出来、
 *    哪一项被月嫂角色收起来，散在两个模板里就一定会对不上（改一处漏一处）。
 *  - 同一份规则要同时给本机（IndexedDB）、云端合并（server.py 的白名单同口径）
 *    和单元测试用，放在这里只认输入、不碰 DOM 也不碰 store。
 *
 * 红线（不是偏好能改的）：
 *  - 四个主栏目（首页/记录/功能/我的）固定，不进逐项显隐配置；
 *  - 底部导航是「槽位配置」：从 14 个候选（主栏目 + 阶段工具）里选 2–5 个并排顺序，
 *    默认四格 首页 · 记录 · 功能 · 我的；「功能」与「我的」至少留一个（留设置入口）；
 *  - 就医红线 / 依据与红线 / 全站红线 / 权威来源 / 双亲协作 不可隐藏
 *    （`PROTECTED_IDS`，服务端同样拒绝写入）；
 *  - 隐藏只是把入口收起来，路由本身不拦，直链与「功能中心」兜底仍可进。
 *
 * 兼容口径：默认（角色 = general）下**全部入口可见、侧栏分组顺序与项数不变**，
 * 阶段默认只调整首页「更多功能」的先后（置顶当前阶段更常用的），不做隐藏——
 * 现有的验收脚本与老用户的书签都按「入口都在」写的。
 */

export type RoleKey = 'general' | 'mom' | 'partner' | 'grandparent' | 'nanny';
export type StageKey = 'pregnancy' | 'postpartum' | 'infant';
export type LayoutGroup =
  | 'work'
  | 'daily'
  | 'birth'
  | 'nb'
  | 'meal'
  | 'growth'
  | 'pick'
  | 'story'
  | 'name'
  | 'coop'
  | 'extra';

export interface LayoutOverride {
  visible?: boolean;
  /** 升序；由界面在整组内按 0,10,20… 赋号，数值越小越靠前 */
  order?: number;
}

export interface LayoutUserScope {
  role?: RoleKey;
  overrides: Record<string, LayoutOverride>;
  /** 可拖动大分类的新顺序（10 组完整排列；缺省或与默认一致时不存） */
  groups?: LayoutGroup[];
  /** 底部导航槽位（2–5 个候选 id，按第 1 格到最后一格排；缺省用默认四格） */
  nav?: string[];
  updatedAt: string;
  by?: string;
}

export interface LayoutFamilyScope {
  overrides: Record<string, LayoutOverride>;
  groups?: LayoutGroup[];
  nav?: string[];
  updatedAt: string;
  by?: string;
}

export interface UiDoc {
  family: LayoutFamilyScope;
  users: Record<string, LayoutUserScope>;
}

export interface LayoutModule {
  id: string;
  label: string;
  path: string;
  icon: string;
  group: LayoutGroup;
  /** 首页「更多功能」里的标题（与侧栏不同的那几项） */
  homeLabel?: string;
  /** 在首页入口网格里出现 */
  home?: boolean;
  /** 主栏目（工作台四格）：固定，不参与逐项显隐/排序 */
  locked?: boolean;
  /** 医疗红线 / 依据 / 权威来源 / 账号协作：不可隐藏、不可排序 */
  protected?: boolean;
}

/** 分组顺序与文案；侧栏和配置页共用，保证两边分组名对得上 */
export const LAYOUT_GROUPS: { key: LayoutGroup; title: string }[] = [
  { key: 'work', title: '工作台' },
  { key: 'daily', title: '记录与知识' },
  { key: 'birth', title: '分娩与产褥' },
  { key: 'nb', title: '新生儿' },
  { key: 'meal', title: '月子' },
  { key: 'growth', title: '婴儿成长' },
  { key: 'pick', title: '准备与采购' },
  { key: 'story', title: '故事 · 睡前' },
  { key: 'name', title: '取名 · 民俗' },
  { key: 'coop', title: '账号与协作' },
  { key: 'extra', title: '参考与支持' },
];

/**
 * 全部入口的清单（与 ui/components.tsx 的 NAV_ITEMS / *_TABS / SIDE_EXTRA 同 id 同路径）。
 * 顺序即默认侧栏顺序；`home` 的项按 HOME_BASE_ORDER 排进首页网格。
 */
export const LAYOUT_MODULES: LayoutModule[] = [
  // 工作台（主栏目固定：底栏默认四格 + 侧栏工作台组；可自定义槽位见 NAV_CATALOG）
  { id: 'home', label: '首页', path: '/', icon: 'home', group: 'work', locked: true, protected: true },
  { id: 'timeline', label: '时间轴', path: '/timeline', icon: 'calendar', group: 'work', locked: true, protected: true },
  { id: 'func', label: '功能', path: '/func', icon: 'grid', group: 'work', locked: true, protected: true },
  { id: 'me', label: '我的', path: '/me', icon: 'user', group: 'work', locked: true, protected: true },

  // 记录与知识（原底栏的孕期记录 / 知识，现在收进「功能」里，也可放回底栏）
  { id: 'log', label: '孕期记录', path: '/log', icon: 'activity', group: 'daily' },
  { id: 'knowledge', label: '知识库', path: '/knowledge', icon: 'book', group: 'daily' },

  // 分娩与产褥
  { id: 'birth', label: '今日', path: '/birth', icon: 'heart', group: 'birth', home: true, homeLabel: '分娩与产褥' },
  { id: 'birth-log', label: '记录', path: '/birth/log', icon: 'activity', group: 'birth' },
  { id: 'birth-checkup', label: '42 天复查', path: '/birth/checkup', icon: 'calendar', group: 'birth', home: true, homeLabel: '42 天复查' },
  { id: 'birth-nanny', label: '月嫂', path: '/birth/nanny', icon: 'users', group: 'birth', home: true, homeLabel: '请月嫂' },
  { id: 'birth-signals', label: '入院信号', path: '/birth/signals', icon: 'alert', group: 'birth' },
  { id: 'birth-know', label: '依据与红线', path: '/birth/know', icon: 'book', group: 'birth', protected: true },

  // 新生儿
  { id: 'nb', label: '今日', path: '/nb', icon: 'baby', group: 'nb', home: true, homeLabel: '新生儿喂养' },
  { id: 'nb-feed', label: '喂养', path: '/nb/feed', icon: 'timer', group: 'nb' },
  { id: 'nb-sleep', label: '睡眠', path: '/nb/sleep', icon: 'moon', group: 'nb' },
  { id: 'nb-diaper', label: '尿与便', path: '/nb/diaper', icon: 'drop', group: 'nb' },
  { id: 'nb-growth', label: '体重·黄疸', path: '/nb/growth', icon: 'scale', group: 'nb' },
  { id: 'nb-care', label: '护理', path: '/nb/care', icon: 'drop', group: 'nb' },
  { id: 'nb-check', label: '今日核查', path: '/nb/check', icon: 'check', group: 'nb' },
  { id: 'nb-shift', label: '交班', path: '/nb/shift', icon: 'copy', group: 'nb' },
  { id: 'nb-plan', label: '清单', path: '/nb/plan', icon: 'file', group: 'nb' },
  { id: 'nb-know', label: '依据', path: '/nb/know', icon: 'book', group: 'nb' },
  { id: 'nb-red', label: '就医红线', path: '/nb/red', icon: 'alert', group: 'nb', protected: true },

  // 月子
  { id: 'meal', label: '今日月子餐', path: '/meal', icon: 'clock', group: 'meal', home: true, homeLabel: '月子餐' },
  { id: 'meal-plan', label: '全期计划', path: '/meal/plan', icon: 'calendar', group: 'meal' },
  { id: 'meal-list', label: '采购清单', path: '/meal/list', icon: 'log', group: 'meal' },
  { id: 'meal-know', label: '依据与红线', path: '/meal/know', icon: 'book', group: 'meal', protected: true },

  // 婴儿成长
  { id: 'growth', label: '本阶段', path: '/growth', icon: 'baby', group: 'growth', home: true, homeLabel: '婴儿成长' },
  { id: 'growth-chart', label: '生长趋势', path: '/growth/chart', icon: 'scale', group: 'growth' },
  { id: 'growth-mile', label: '发育标志', path: '/growth/milestone', icon: 'activity', group: 'growth' },
  { id: 'growth-food', label: '辅食进阶', path: '/growth/food', icon: 'pill', group: 'growth' },
  { id: 'growth-vac', label: '疫苗排期', path: '/growth/vac', icon: 'calendarCheck', group: 'growth' },
  { id: 'growth-know', label: '口径与边界', path: '/growth/know', icon: 'book', group: 'growth' },

  // 准备与采购
  { id: 'pick', label: '选品清单', path: '/pick', icon: 'file', group: 'pick', home: true, homeLabel: '选品清单' },

  // 故事 · 睡前
  { id: 'story', label: '今天', path: '/story', icon: 'moon', group: 'story', home: true, homeLabel: '睡前故事' },
  { id: 'story-all', label: '全部故事', path: '/story/all', icon: 'book', group: 'story' },
  { id: 'story-mine', label: '常讲', path: '/story/mine', icon: 'heart', group: 'story' },
  { id: 'story-picture', label: '有声绘本', path: '/story/picture', icon: 'bell', group: 'story' },

  // 取名 · 民俗
  { id: 'name', label: '八字取名', path: '/name', icon: 'moon', group: 'name', home: true, homeLabel: '八字取名' },

  // 账号与协作
  { id: 'coop', label: '双亲协作', path: '/coop', icon: 'users', group: 'coop', home: true, homeLabel: '双亲协作', protected: true },

  // 参考与支持
  { id: 'tour', label: '功能介绍', path: '/tour', icon: 'book', group: 'extra' },
  { id: 'metrics', label: '指标参考', path: '/metrics', icon: 'activity', group: 'extra' },
  { id: 'news', label: '母婴资讯', path: '/news', icon: 'rss', group: 'extra' },
  { id: 'sources', label: '权威来源', path: '/sources', icon: 'shield', group: 'extra', protected: true },
  { id: 'redflags', label: '全站红线', path: '/redflags', icon: 'alert', group: 'extra', protected: true },
];

/**
 * 底部导航候选（主栏目 + 阶段工具）：
 * 默认四格是 首页 · 记录 · 功能 · 我的（时间轴即「记录」，孕期记录与知识收进「功能」）。
 * 底栏可以自定义：从这里选 2–5 个排进槽位；「记录」里的 path 指向统一事件流 /timeline。
 */
export interface NavCatalogItem {
  id: string;
  label: string;
  icon: string;
  path: string;
  kind: 'main' | 'stage';
  desc: string;
}

export const NAV_CATALOG: NavCatalogItem[] = [
  // 主栏目
  { id: 'home', label: '首页', icon: 'home', path: '/', kind: 'main', desc: '今天做什么 · 阶段任务与快捷记录' },
  { id: 'timeline', label: '记录', icon: 'log', path: '/timeline', kind: 'main', desc: '统一记录流 · 待办与左滑撤销' },
  { id: 'func', label: '功能', icon: 'grid', path: '/func', kind: 'main', desc: '全部工具与阶段模块 · 搜索与最近使用' },
  { id: 'knowledge', label: '知识', icon: 'book', path: '/knowledge', kind: 'main', desc: '科普与反误区 · 证据等级' },
  { id: 'me', label: '我的', icon: 'user', path: '/me', kind: 'main', desc: '账号 · 界面与导航 · 主题 · 数据' },
  // 阶段工具
  { id: 'log', label: '孕期记录', icon: 'activity', path: '/log', kind: 'stage', desc: '产检 · 体征 · 胎动宫缩 · 用药 · 花费' },
  { id: 'birth', label: '分娩与产褥', icon: 'heart', path: '/birth', kind: 'stage', desc: '入院信号 · 恢复记录 · 42 天复查' },
  { id: 'nb', label: '新生儿', icon: 'baby', path: '/nb', kind: 'stage', desc: '喂养 · 睡眠 · 尿便 · 体重黄疸' },
  { id: 'meal', label: '月子餐', icon: 'clock', path: '/meal', kind: 'stage', desc: '42 天六餐 · 全期计划 · 采购' },
  { id: 'growth', label: '婴儿成长', icon: 'scale', path: '/growth', kind: 'stage', desc: '生长趋势 · 发育标志 · 疫苗' },
  { id: 'pick', label: '选品清单', icon: 'file', path: '/pick', kind: 'stage', desc: '待产与囤货 · 价格与采购' },
  { id: 'story', label: '睡前故事', icon: 'moon', path: '/story', kind: 'stage', desc: '每天换 · 全部故事 · 常讲' },
  { id: 'name', label: '八字取名', icon: 'moon', path: '/name', kind: 'stage', desc: '四柱排盘 · 取字' },
  { id: 'coop', label: '双亲协作', icon: 'users', path: '/coop', kind: 'stage', desc: '邀请码 · 家人共用记录' },
];

export const NAV_DEFAULT: string[] = ['home', 'timeline', 'func', 'me'];
export const NAV_MIN = 2;
export const NAV_MAX = 5;

const NAV_BY_ID: Record<string, NavCatalogItem> = {};
NAV_CATALOG.forEach(function (n) {
  NAV_BY_ID[n.id] = n;
});

export function isNavId(id: string): boolean {
  return Boolean(NAV_BY_ID[id]);
}

export function navItemOf(id: string): NavCatalogItem | undefined {
  return NAV_BY_ID[id];
}

/**
 * 把任意输入收敛成合法底栏槽位：只认候选 id、去重保序、截到 5 个；
 * 少于 2 个、或「功能」「我的」一个都不剩（没有设置入口）时返回 undefined（回落默认）。
 */
export function cleanNav(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const id = raw[i];
    if (typeof id !== 'string' || !NAV_BY_ID[id]) continue;
    if (out.indexOf(id) >= 0) continue;
    out.push(id);
    if (out.length >= NAV_MAX) break;
  }
  if (out.length < NAV_MIN) return undefined;
  if (out.indexOf('func') < 0 && out.indexOf('me') < 0) return undefined;
  return out;
}

/**
 * 可拖动的大分类：工作台（主栏目）固定排最前，其余 10 组可调整先后。
 * 默认顺序与 LAYOUT_GROUPS 保持一致。
 */
export const REORDER_GROUPS: LayoutGroup[] = LAYOUT_GROUPS.map(function (g) {
  return g.key;
}).filter(function (k) {
  return k !== 'work';
});

/**
 * 把任意输入收敛成 10 组完整排列；未知/重复/工作台丢弃，缺的按默认序补在末尾。
 * 没有可识别项时返回 undefined（不落库）；只要写过组序（哪怕是默认序）就保留完整排列，
 * 这样「个人显式改回默认」才能压住家庭布局里的自定义组序。
 */
export function cleanGroups(raw: unknown): LayoutGroup[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: LayoutGroup[] = [];
  for (let i = 0; i < raw.length && out.length < REORDER_GROUPS.length; i++) {
    const k = raw[i];
    if (typeof k !== 'string') continue;
    if (REORDER_GROUPS.indexOf(k as LayoutGroup) < 0) continue;
    if (out.indexOf(k as LayoutGroup) >= 0) continue;
    out.push(k as LayoutGroup);
  }
  if (!out.length) return undefined;
  for (let i = 0; i < REORDER_GROUPS.length; i++) {
    if (out.indexOf(REORDER_GROUPS[i]) < 0) out.push(REORDER_GROUPS[i]);
  }
  return out;
}

export const ROLE_KEYS: RoleKey[] = ['general', 'mom', 'partner', 'grandparent', 'nanny'];

export interface RoleTemplate {
  label: string;
  desc: string;
  /** 这个角色默认不显示的入口（服务端/解析都会再过一遍保护名单） */
  hidden: string[];
  /** 置顶顺序：列在前面的入口在本组内先出现 */
  order: string[];
}

export const ROLE_TEMPLATES: Record<RoleKey, RoleTemplate> = {
  general: {
    label: '通用',
    desc: '全部入口按默认显示',
    hidden: [],
    order: [],
  },
  mom: {
    label: '孕产妈妈',
    desc: '置顶分娩与产褥、42 天复查、月子餐、记录',
    hidden: [],
    order: ['birth', 'birth-checkup', 'meal', 'birth-log', 'log'],
  },
  partner: {
    label: '伴侣',
    desc: '置顶待办、记录、交班与喂养',
    hidden: [],
    order: ['timeline', 'log', 'nb-shift', 'nb-feed', 'nb', 'birth'],
  },
  grandparent: {
    label: '祖辈',
    desc: '置顶喂养、睡眠、尿便、知识与睡前故事',
    hidden: [],
    order: ['nb', 'nb-feed', 'nb-sleep', 'nb-diaper', 'knowledge', 'story'],
  },
  nanny: {
    label: '月嫂',
    desc: '只留新生儿照护、交班、清单与依据；收起妈妈身体记录等',
    hidden: [
      'birth',
      'birth-log',
      'birth-checkup',
      'birth-nanny',
      'birth-signals',
      'meal',
      'meal-plan',
      'meal-list',
      'name',
      'pick',
      'growth',
      'growth-chart',
      'growth-food',
      'growth-vac',
      'story-all',
      'story-mine',
      'story-picture',
      'tour',
      'news',
      'metrics',
    ],
    order: ['nb', 'nb-feed', 'nb-sleep', 'nb-diaper', 'nb-shift', 'nb-care', 'nb-plan'],
  },
};

/** 首页「更多功能」的默认顺序（与历史版一致） */
export const HOME_BASE_ORDER: string[] = [
  'birth',
  'birth-nanny',
  'birth-checkup',
  'nb',
  'growth',
  'meal',
  'pick',
  'name',
  'coop',
  'story',
];

/**
 * 阶段默认只排首页先后：当前阶段每天要点的入口放前面，**不隐藏任何一项**。
 * 每个阶段数组必须包含全部 10 个首页入口（单元测试会校验）。
 */
export const STAGE_HOME_ORDER: Record<StageKey, string[]> = {
  pregnancy: ['birth', 'birth-checkup', 'birth-nanny', 'meal', 'pick', 'name', 'nb', 'growth', 'coop', 'story'],
  postpartum: ['birth', 'meal', 'birth-checkup', 'birth-nanny', 'nb', 'pick', 'story', 'growth', 'coop', 'name'],
  infant: ['nb', 'growth', 'story', 'pick', 'meal', 'coop', 'birth', 'birth-checkup', 'birth-nanny', 'name'],
};

const BY_ID: Record<string, LayoutModule> = {};
for (let i = 0; i < LAYOUT_MODULES.length; i++) BY_ID[LAYOUT_MODULES[i].id] = LAYOUT_MODULES[i];

const BASE_HOME_IDS: Record<string, boolean> = {};
HOME_BASE_ORDER.forEach(function (id) {
  BASE_HOME_IDS[id] = true;
});

export function moduleOf(id: string): LayoutModule | undefined {
  return BY_ID[id];
}

export function isProtectedId(id: string): boolean {
  const m = BY_ID[id];
  return Boolean(m && m.protected);
}

/** 可配置的入口：非固定底栏、非红线/依据/账号类 */
export function isConfigurable(id: string): boolean {
  const m = BY_ID[id];
  return Boolean(m && !m.protected && !m.locked);
}

/** 某一分组里可配置的入口（按默认顺序） */
export function configurableOfGroup(group: LayoutGroup): LayoutModule[] {
  return LAYOUT_MODULES.filter(function (m) {
    return m.group === group && !m.protected && !m.locked;
  });
}

export function emptyUi(): UiDoc {
  return { family: { overrides: {}, updatedAt: '' }, users: {} };
}

function cleanOverrides(raw: unknown): Record<string, LayoutOverride> {
  const out: Record<string, LayoutOverride> = {};
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;
  const keys = Object.keys(src);
  let n = 0;
  for (let i = 0; i < keys.length; i++) {
    const id = keys[i];
    if (!isConfigurable(id)) continue;
    const v = src[id];
    if (!v || typeof v !== 'object') continue;
    const rec = v as Record<string, unknown>;
    const item: LayoutOverride = {};
    if (typeof rec.visible === 'boolean') item.visible = rec.visible;
    if (typeof rec.order === 'number' && isFinite(rec.order)) {
      item.order = Math.max(0, Math.min(9999, Math.round(rec.order)));
    }
    if (item.visible !== undefined || item.order !== undefined) {
      out[id] = item;
      n += 1;
      if (n >= 200) break;
    }
  }
  return out;
}

function cleanRole(raw: unknown): RoleKey {
  return typeof raw === 'string' && ROLE_KEYS.indexOf(raw as RoleKey) >= 0 ? (raw as RoleKey) : 'general';
}

function cleanFamily(raw: unknown): LayoutFamilyScope {
  if (!raw || typeof raw !== 'object') return { overrides: {}, updatedAt: '' };
  const r = raw as Record<string, unknown>;
  const out: LayoutFamilyScope = {
    overrides: cleanOverrides(r.overrides),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
  };
  if (typeof r.by === 'string' && r.by) out.by = r.by.slice(0, 64);
  const groups = cleanGroups(r.groups);
  if (groups) out.groups = groups;
  const nav = cleanNav(r.nav);
  if (nav) out.nav = nav;
  return out;
}

function cleanUserScope(raw: unknown): LayoutUserScope {
  if (!raw || typeof raw !== 'object') return { role: 'general', overrides: {}, updatedAt: '' };
  const r = raw as Record<string, unknown>;
  const out: LayoutUserScope = {
    role: cleanRole(r.role || ''),
    overrides: cleanOverrides(r.overrides),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
  };
  if (typeof r.by === 'string' && r.by) out.by = r.by.slice(0, 64);
  const groups = cleanGroups(r.groups);
  if (groups) out.groups = groups;
  const nav = cleanNav(r.nav);
  if (nav) out.nav = nav;
  return out;
}

/** 把服务端/本机读回来的任何形状收敛成合法 UiDoc（未知模块、非法值一律丢弃） */
export function cleanUi(raw: unknown): UiDoc {
  if (!raw || typeof raw !== 'object') return emptyUi();
  const r = raw as Record<string, unknown>;
  const out = emptyUi();
  out.family = cleanFamily(r.family);
  if (r.users && typeof r.users === 'object') {
    const users = r.users as Record<string, unknown>;
    const names = Object.keys(users);
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      if (!n || n.length > 64) continue;
      const u = cleanUserScope(users[n]);
      out.users[n] = u;
    }
  }
  return out;
}

function stampOf(scope: { updatedAt?: string; overrides?: Record<string, unknown>; role?: string } | null | undefined): string {
  if (!scope) return '';
  return String(scope.updatedAt || '');
}

function hasOverrides(scope: { overrides?: Record<string, unknown> } | null | undefined): boolean {
  return Boolean(scope && scope.overrides && Object.keys(scope.overrides).length);
}

function hasGroups(scope: { groups?: unknown[] } | null | undefined): boolean {
  return Boolean(scope && scope.groups && scope.groups.length);
}

function hasNav(scope: { nav?: unknown[] } | null | undefined): boolean {
  return Boolean(scope && scope.nav && scope.nav.length);
}

function hasScopeContent(
  scope: { overrides?: Record<string, unknown>; groups?: unknown[]; nav?: unknown[] } | null | undefined
): boolean {
  return hasOverrides(scope) || hasGroups(scope) || hasNav(scope);
}

/** 同一用户/家庭范围取新：时间戳相同则保留有内容的那份，都有内容以远端为准 */
function pickScope<T extends { updatedAt: string }>(local: T | undefined, remote: T | undefined, contentOf: (x: T) => boolean): T | undefined {
  if (!local) return remote;
  if (!remote) return local;
  const lt = stampOf(local);
  const rt = stampOf(remote);
  if (rt > lt) return remote;
  if (lt > rt) return local;
  if (contentOf(remote)) return remote;
  return local;
}

/** 合并本机与远端的 ui：家庭布局、每个用户覆盖各自按 updatedAt 取新 */
export function mergeUi(localRaw: unknown, remoteRaw: unknown): UiDoc {
  const local = cleanUi(localRaw);
  const remote = cleanUi(remoteRaw);
  const out = emptyUi();
  const fam = pickScope(local.family, remote.family, hasScopeContent);
  out.family = fam ? fam : { overrides: {}, updatedAt: '' };
  const names: Record<string, boolean> = {};
  Object.keys(local.users).forEach(function (n) { names[n] = true; });
  Object.keys(remote.users).forEach(function (n) { names[n] = true; });
  Object.keys(names).forEach(function (n) {
    const a = local.users[n];
    const b = remote.users[n];
    const picked = pickScope(a, b, function (x) {
      return Boolean(x.role && x.role !== 'general') || hasScopeContent(x);
    });
    if (picked) out.users[n] = picked;
  });
  return out;
}

/** ui 文档的最新修改时间（用于判断登录/同步后要不要回推） */
export function uiStamp(ui: UiDoc | null | undefined): string {
  if (!ui) return '';
  let max = stampOf(ui.family);
  Object.keys(ui.users).forEach(function (n) {
    const t = stampOf(ui.users[n]);
    if (t > max) max = t;
  });
  return max;
}

export function hasUi(ui: UiDoc | null | undefined): boolean {
  if (!ui) return false;
  if (hasScopeContent(ui.family)) return true;
  return Object.keys(ui.users).some(function (n) {
    const u = ui.users[n];
    return Boolean((u.role && u.role !== 'general') || hasScopeContent(u));
  });
}

/** 登录前用 `_local` 存的本机偏好：登录后如果这个账号还没有条目就接过去 */
export function adoptLocalUi(uiRaw: unknown, username: string): { ui: UiDoc; changed: boolean } {
  const ui = cleanUi(uiRaw);
  if (!username || ui.users[username] || !ui.users['_local']) return { ui: ui, changed: false };
  const src = ui.users['_local'];
  const users = { ...ui.users };
  users[username] = { ...src, by: username };
  delete users['_local'];
  return { ui: { ...ui, users: users }, changed: true };
}

/** 当前登录用户（未登录时用 `_local`）的覆盖范围键 */
export function userKeyOf(username?: string | null): string {
  return username || '_local';
}

export interface ResolvedLayout {
  stage: StageKey;
  role: RoleKey;
  visible: Record<string, boolean>;
  /** 侧栏/分组内的最终顺序（默认按目录分组序） */
  order: Record<string, number>;
  /** 首页「更多功能」的最终顺序（默认按阶段序） */
  homeOrder: Record<string, number>;
  /** 大分类的最终顺序：工作台固定最前，其余 10 组按个人 > 家庭 > 默认 */
  groupOrder: LayoutGroup[];
  /** 是否有人显式调过大分类顺序（个人或家庭）。为 false 时首页仍按阶段默认序 */
  groupsCustom: boolean;
  /** 底部导航槽位（生效值：个人 > 家庭 > 默认四格） */
  nav: string[];
  /** 是否有人显式配置过底部导航（个人或家庭） */
  navCustom: boolean;
}

/**
 * 按下标/大分类顺序给入口列表做稳定排序（同组保持原先后）。
 * 手机端没有侧栏，调了大分类顺序后要靠首页「更多功能」跟着变才看得到效果。
 */
export function arrangeByGroup<T extends { key?: string; id?: string }>(items: T[], groupOrder: LayoutGroup[]): T[] {
  const rank: Record<string, number> = {};
  groupOrder.forEach(function (g, i) {
    rank[g] = i;
  });
  return items
    .map(function (it, i) {
      const m = moduleOf(it.key || it.id || '');
      const r = m && rank[m.group] !== undefined ? rank[m.group] : groupOrder.length;
      return { it: it, i: i, r: r };
    })
    .sort(function (a, b) {
      return a.r === b.r ? a.i - b.i : a.r - b.r;
    })
    .map(function (x) {
      return x.it;
    });
}

/** 解析最终生效的显隐与排序：个人 > 家庭 > 角色模板 > 阶段默认 */
export function resolveLayout(input: { stage: StageKey; ui: unknown; username?: string | null }): ResolvedLayout {
  const ui = cleanUi(input.ui);
  const key = userKeyOf(input.username);
  const user = ui.users[key] || { role: 'general' as RoleKey, overrides: {}, updatedAt: '' };
  const family = ui.family;
  const role = cleanRole(user.role || 'general');
  const tpl = ROLE_TEMPLATES[role] || ROLE_TEMPLATES.general;
  const groupOrder: LayoutGroup[] = (['work'] as LayoutGroup[]).concat(user.groups || family.groups || REORDER_GROUPS);
  const groupsCustom = Boolean(user.groups || family.groups);

  const roleHidden: Record<string, boolean> = {};
  tpl.hidden.forEach(function (id) {
    if (isConfigurable(id)) roleHidden[id] = true;
  });
  const roleOrder: Record<string, number> = {};
  tpl.order.forEach(function (id, i) {
    if (BY_ID[id] && !BY_ID[id].locked && !BY_ID[id].protected) roleOrder[id] = (i + 1) * 0.001;
  });

  const groupIdx: Record<LayoutGroup, number> = {
    work: 0, daily: 0, birth: 0, nb: 0, meal: 0, growth: 0, pick: 0, story: 0, name: 0, coop: 0, extra: 0,
  };
  const baseOrder: Record<string, number> = {};
  for (let i = 0; i < LAYOUT_MODULES.length; i++) {
    const m = LAYOUT_MODULES[i];
    const idx = groupIdx[m.group];
    baseOrder[m.id] = (idx + 1) * 10;
    groupIdx[m.group] = idx + 1;
  }
  // 首页入口的默认先后跟随阶段（不是分组默认序）
  const stageList = STAGE_HOME_ORDER[input.stage] || STAGE_HOME_ORDER.pregnancy;
  const homeBase: Record<string, number> = { ...baseOrder };
  stageList.forEach(function (id, i) {
    if (HOME_BASE_ORDER.indexOf(id) >= 0) homeBase[id] = (i + 1) * 10;
  });

  const explicitOrder: Record<string, number> = {};
  for (let i = 0; i < LAYOUT_MODULES.length; i++) {
    const m = LAYOUT_MODULES[i];
    if (m.protected || m.locked) continue;
    const uo = user.overrides[m.id];
    const fo = family.overrides[m.id];
    const ex = uo && uo.order !== undefined ? uo.order : fo && fo.order !== undefined ? fo.order : undefined;
    if (ex !== undefined) explicitOrder[m.id] = ex;
  }
  const visible: Record<string, boolean> = {};
  const order: Record<string, number> = {};
  const homeOrder: Record<string, number> = {};
  for (let i = 0; i < LAYOUT_MODULES.length; i++) {
    const m = LAYOUT_MODULES[i];
    if (m.protected || m.locked) {
      visible[m.id] = true;
      order[m.id] = baseOrder[m.id];
      homeOrder[m.id] = homeBase[m.id];
      continue;
    }
    const uo = user.overrides[m.id];
    const fo = family.overrides[m.id];
    const v = uo && uo.visible !== undefined ? uo.visible : fo && fo.visible !== undefined ? fo.visible : !roleHidden[m.id];
    visible[m.id] = v !== false;
    const explicit = explicitOrder[m.id];
    const shared = roleOrder[m.id] !== undefined ? roleOrder[m.id] : undefined;
    order[m.id] = explicit !== undefined ? explicit : shared !== undefined ? shared : baseOrder[m.id];
    homeOrder[m.id] = shared !== undefined ? shared : homeBase[m.id];
  }
  // 首页入口的「组内排序」：侧栏里调整的 order 是一组内的相对序号（0,10,20…），
  // 不能直接拿去和首页的阶段序（10,20,…）/角色置顶序（0.001…）比大小 ——
  // 否则把「故事」往下挪一格，反而会让它从首页最后跳到最前。
  // 这里只把它当成「这几个首页入口之间的换位」：按 order 排出先后，
  // 再依次填回它们原本占着的那几个槽位。
  const homeExplicitIds = HOME_BASE_ORDER.filter(function (id) {
    return BASE_HOME_IDS[id] && explicitOrder[id] !== undefined;
  });
  if (homeExplicitIds.length > 1) {
    const slots = homeExplicitIds
      .map(function (id) {
        return homeOrder[id];
      })
      .sort(function (a, b) {
        return a - b;
      });
    const ranked = homeExplicitIds.slice().sort(function (a, b) {
      const d = explicitOrder[a] - explicitOrder[b];
      return d !== 0 ? d : homeOrder[a] - homeOrder[b];
    });
    ranked.forEach(function (id, i) {
      homeOrder[id] = slots[i];
    });
  }
  // 底部导航：个人 > 家庭 > 默认四格（cleanUi 已清洗；这里再兜一次非法值）
  const navSrc = cleanNav(user.nav) || cleanNav(family.nav);
  const nav = navSrc ? navSrc.slice() : NAV_DEFAULT.slice();
  return {
    stage: input.stage,
    role: role,
    visible: visible,
    order: order,
    homeOrder: homeOrder,
    groupOrder: groupOrder,
    groupsCustom: groupsCustom,
    nav: nav,
    navCustom: Boolean(navSrc),
  };
}

export interface LayoutView extends ResolvedLayout {
  show(id: string): boolean;
  /**
   * 过滤 + 排序（侧栏分组 / 配置页用）。`includeHidden` 为 true 时保留隐藏项
   * （配置页/全部功能弹层用，隐藏项仍排在它本来的位置，方便再打开）。
   */
  arrange<T extends { key?: string; id?: string }>(items: T[], includeHidden?: boolean): T[];
  /** 同 arrange，但按首页「更多功能」的阶段默认序排 */
  arrangeHome<T extends { key?: string; id?: string }>(items: T[], includeHidden?: boolean): T[];
}

export function makeView(r: ResolvedLayout): LayoutView {
  function arrangeWith<T extends { key?: string; id?: string }>(
    items: T[],
    map: Record<string, number>,
    includeHidden?: boolean
  ): T[] {
    const keyOf = function (it: T): string {
      return it.key || it.id || '';
    };
    const list = items
      .map(function (it, idx) {
        return { it: it, idx: idx };
      })
      .filter(function (x) {
        return includeHidden || r.visible[keyOf(x.it)] !== false;
      })
      .sort(function (a, b) {
        const ka = keyOf(a.it);
        const kb = keyOf(b.it);
        const oa = map[ka] !== undefined ? map[ka] : (a.idx + 1) * 1000;
        const ob = map[kb] !== undefined ? map[kb] : (b.idx + 1) * 1000;
        return oa === ob ? a.idx - b.idx : oa - ob;
      });
    return list.map(function (x) {
      return x.it;
    });
  }
  const view: LayoutView = {
    stage: r.stage,
    role: r.role,
    visible: r.visible,
    order: r.order,
    homeOrder: r.homeOrder,
    groupOrder: r.groupOrder,
    groupsCustom: r.groupsCustom,
    nav: r.nav,
    navCustom: r.navCustom,
    show: function (id: string) {
      if (r.visible[id] === undefined) return true;
      return r.visible[id] !== false;
    },
    arrange: function <T extends { key?: string; id?: string }>(items: T[], includeHidden?: boolean): T[] {
      return arrangeWith(items, r.order, includeHidden);
    },
    arrangeHome: function <T extends { key?: string; id?: string }>(items: T[], includeHidden?: boolean): T[] {
      return arrangeWith(items, r.homeOrder, includeHidden);
    },
  };
  return view;
}

export function resolveView(input: { stage: StageKey; ui: unknown; username?: string | null }): LayoutView {
  return makeView(resolveLayout(input));
}
