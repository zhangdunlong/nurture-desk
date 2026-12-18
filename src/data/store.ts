import { useSyncExternalStore } from 'react';
import { clearAll, del, readAll, write, writeMany, type BabyInfo, type Ev, type NbBirthInfo, type Profile } from './db';
import { isYMD, todayYMD } from '../lib/date';
import { watchDay } from '../lib/daywatch';
import { defaultProfile, hasProfile } from './seed';
import { favIds, toldOf, STORY_FAV, STORY_TOLD, type Told } from '../lib/story/marks';
import { feeOfEvent, type FeeRec } from '../lib/fee';
import { mergeEvents, pullRemote, pushRemote, remoteAvailable, setUnauthorizedHandler } from './sync';
import {
  adoptLocalUi,
  cleanGroups,
  cleanNav,
  cleanUi,
  emptyUi,
  hasUi,
  mergeUi,
  uiStamp,
  type LayoutGroup,
  type LayoutOverride,
  type RoleKey,
  type UiDoc,
} from '../lib/layout/core';
import {
  adoptLocalRecent,
  cleanRecent,
  clearRecentOf,
  emptyRecent,
  recentScopeOf,
  recentUserKey,
  setRecentFirstDoc,
  visitRecent,
  type RecentDoc,
} from '../lib/layout/recent';
import {
  adoptLocalTheme,
  cleanTheme,
  cleanThemeScope,
  emptyTheme,
  hasTheme,
  isDefaultTheme,
  mergeTheme,
  needsThemePush,
  themeScopeOf,
  themeStamp,
  themeUserKey,
  type ThemeDoc,
  type ThemeScope,
} from '../lib/theme/core';
import {
  adoptLocalBrand,
  brandScopeOf,
  brandUserKey,
  cleanBrand,
  cleanBrandScope,
  emptyBrand,
  isDefaultBrand,
  type BrandDoc,
  type BrandScope,
} from '../lib/brand/core';
import { initApi, lanes, useLane } from './api';
import { addTombstone, removeTombstone, splitTrash } from '../lib/trash';
import {
  clearToken,
  enterLocalMode,
  fetchStatus,
  getToken,
  isLocalMode,
  leaveLocalMode,
  login as apiLogin,
  logout as apiLogout,
  register as apiRegister,
  type AuthUser,
  type Household,
} from './auth';

/**
 * 登录态四态：
 *  - loading：还在问服务端
 *  - anon   ：服务端在、但没登录 → 全站挡在登录页（数据一条都读不到）
 *  - user   ：已登录，双亲共享同一份数据
 *  - local  ：服务端不可达（离线/静态预览）或用户显式选了「仅本机使用」
 */
export type Phase = 'loading' | 'anon' | 'user' | 'local';

export interface AppState {
  ready: boolean;
  profile: Profile;
  events: Ev[];
  /**
   * 软删掉的记录（墓碑，`deletedAt` 非空）。三个用途缺一不可：
   *  1. 回收站要能列出来并恢复；
   *  2. 推送时必须带上，否则另一台设备拉全量会把删掉的那条又带回来；
   *  3. 读库时也据此把墓碑挡在 events 外面——两者不能混在一起，
   *     否则「已删除」会被当成有效记录算进进度、条数、统计。
   */
  trash: Ev[];
  /** 真实「今天」，不受预览影响：写记录时用它，避免预览日期污染数据 */
  realToday: string;
  /** 生效的「今天」，可能被预览日期覆盖；界面上的推算一律用它 */
  today: string;
  /** 预览（演示）日期；null = 正常模式。只存本机 localStorage，不进同步、不进备份 */
  previewDate: string | null;
  storage: 'idb' | 'memory' | 'synced';
  syncing: boolean;
  lastSync: string;
  /** 登录态 */
  phase: Phase;
  user: AuthUser | null;
  household: Household | null;
  /** 服务端是否可达（false 只能是 local 模式） */
  serverAvailable: boolean;
  /**
   * 游客态被挡下的写操作次数。
   *
   * 为什么用计数器而不是「被挡」布尔量：用户可能连点几下「记一次」，
   * 布尔量第二次不再变化，界面就不会重新提示，看起来像没反应。
   * 每被挡一次加一，提示条重新计时。
   */
  blocked: number;
  /** 最近一次被挡下的是什么事（「产检记录」「花费记账」…），拼提示语用 */
  blockedWhat: string;
  /**
   * 配了远端链路（网页在 CF、数据在家里），但这次一条都连不上。
   *
   * 和「本来就没有服务端」必须分开：前者要明确说「云端那条记录还在，
   * 别在这里重复记一遍」，后者什么都不用说。两者界面都落到 local 模式，
   * 靠这个字段决定要不要出提示。
   */
  linkDown: boolean;
  /** 首次使用：服务端还没有任何账号 */
  hasUsers: boolean;
  /**
   * 登录成功、正在取家里的数据。
   *
   * 和 ready 分开：ready=false 是「连本机的都还没读到」，那一瞬间任何页面都渲染不了；
   * pulling 是「本机已经读了，还在等服务端那份」。前者只能等，后者可以让人先进入。
   */
  pulling: boolean;
  /**
   * 界面入口布局：家庭布局（发起人）+ 每用户覆盖（角色模板/显隐/排序）。
   * 本机 IndexedDB kv 存一份，登录后随 /api/state 与云端按 updatedAt 合并。
   */
  ui: UiDoc;
  /**
   * 最近使用：每个账号在这台设备上的入口使用记录 + 个人「最近使用优先」开关。
   * 只存本机 kv（key=recent），不随 ui 推送、不进家庭布局——家人各记各的。
   */
  recent: RecentDoc;
  /**
   * 主题与背景（背景色 / 主色 / 自定义背景图）：每个账号一套。
   * 本机 IndexedDB kv 存一份（key=theme），登录后随 /api/state 与云端按账号 + updatedAt 合并。
   */
  theme: ThemeDoc;
  /**
   * 名称与图标（侧栏/登录页/标题的「暖橙育儿台」自定义）：每个账号在这台设备上一套。
   * 只存本机 kv（key=brand），不推云端——见 lib/brand/core.ts 文件头。
   */
  brand: BrandDoc;
}


const PREVIEW_KEY = 'nd_preview_date';

function readPreview(): string | null {
  try {
    const v = window.localStorage.getItem(PREVIEW_KEY);
    return v && isYMD(v) ? v : null;
  } catch {
    return null;
  }
}

const realToday0 = todayYMD();
const preview0 = readPreview();

let state: AppState = {
  ready: false,
  profile: defaultProfile(),
  events: [],
  trash: [],
  realToday: realToday0,
  today: preview0 || realToday0,
  previewDate: preview0,
  storage: 'idb',
  syncing: false,
  lastSync: '',
  phase: 'loading',
  user: null,
  household: null,
  serverAvailable: false,
  linkDown: false,
  hasUsers: false,
  blocked: 0,
  blockedWhat: '',
  pulling: false,
  ui: emptyUi(),
  recent: emptyRecent(),
  theme: emptyTheme(),
  brand: emptyBrand(),
};

/**
 * 切换预览日期：把「今天」当作指定日期，用于查看未来阶段（月子餐第 X 天、宝宝 3 个月等）。
 * 只影响界面推算，不改动已存数据；传 null 即回到真实今天。
 */
export function setPreviewDate(ymd: string | null): void {
  const next = ymd && isYMD(ymd) ? ymd : null;
  try {
    if (next) window.localStorage.setItem(PREVIEW_KEY, next);
    else window.localStorage.removeItem(PREVIEW_KEY);
  } catch {
    // 隐私模式下写不了 localStorage，仅本会话生效
  }
  state = {
    ...state,
    previewDate: next,
    realToday: todayYMD(),
    today: next || todayYMD(),
  };
  emit();
}

const listeners: (() => void)[] = [];

/**
 * 重算「今天」。跨过零点（或在后台放了一夜）之后，真实今天变了就要换掉，
 * 预览日期优先（预览是用户明确选的，不能被日期翻页冲掉）。
 * 返回是否真的变了 —— 没变就一条都不动，避免每分钟都触发一次全应用重渲染。
 */
export function refreshDay(): boolean {
  const rt = todayYMD();
  if (rt === state.realToday) return false;
  state = { ...state, realToday: rt, today: state.previewDate || rt };
  emit();
  return true;
}

function emit() {
  for (let i = 0; i < listeners.length; i++) listeners[i]();
}

export function subscribe(fn: () => void): () => void {
  listeners.push(fn);
  return function () {
    const i = listeners.indexOf(fn);
    if (i >= 0) listeners.splice(i, 1);
  };
}

export function getState(): AppState {
  return state;
}

export function useApp(): AppState {
  return useSyncExternalStore(subscribe, getState);
}

let seq = 0;
export function makeId(): string {
  seq += 1;
  return 'e' + Date.now().toString(36) + '-' + seq.toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
}

/**
 * 现在这条会话能不能产生新数据。
 *
 *  - user  ：已登录。数据进自己的家，双亲同步。
 *  - local ：服务端不可达（离线、静态预览、家里那台机器关机）。数据只在IndexedDB。
 *            这条仍然允许写 —— 断网就没法记录的话，这个工具在最需要它的时候正好失效。
 *  - anon  ：服务端在、但没登录 = 游客。只读浏览 + 建档，写操作一律挡下。
 *  - loading：还没问完服务端，谁都不许写，避免「先写进本机、登进另一个家」的串账。
 */
export function canWrite(): boolean {
  if (state.phase === 'user' && state.user && state.user.role === 'viewer') return false;
  return state.phase === 'user' || state.phase === 'local';
}

/** 只读成员：能看同一份数据，写入口由数据层统一挡下（服务端也挡） */
export function isViewer(): boolean {
  return Boolean(state.phase === 'user' && state.user && state.user.role === 'viewer');
}

/**
 * 把一次写操作挡下来，并让界面弹一次说明。
 *
 * 返回 true 表示「已经挡了，调用方直接收工」。
 * 之所以要在这里挡而不是只靠界面禁用：写入口有二十来个（记录、体征、照片、收藏…），
 * 漏掉任何一个都会在游客态静默写库，而界面又看不到——最后表现为「怎么游客也能存」。
 * 数据层挡死，界面再负责好看。
 */
export function blockWrite(what: string): boolean {
  if (canWrite()) return false;
  state = { ...state, blocked: state.blocked + 1, blockedWhat: what };
  emit();
  return true;
}

/** 推给服务端的全量：活着的 + 墓碑。
 *  漏掉墓碑的后果很具体——这台删了、那台没收到，下次任一设备拉全量又把它带回来，
 *  表现为「删掉的记录过一会儿自己回来了」。 */
function pushableEvents(): Ev[] {
  return state.events.concat(state.trash);
}

/** 防抖推送：连续记录时合并为一次请求。 */
let pushTimer: number | null = null;
// 当前页面确认过的登录会话。其他标签页换号后，不能拿新凭据发送旧页面的状态。
let sessionToken = '';
let dirtyThemeUser = '';
// 每次重读本地/远端数据递增：换号、登出或重试之后，旧请求的结果一律丢弃。
let loadSeq = 0;

/** 取消还没发出的防抖任务。换号或重读数据前必须做，避免拿新凭据发送旧页面的状态。 */
function cancelPendingPush(): void {
  if (pushTimer !== null) {
    window.clearTimeout(pushTimer);
    pushTimer = null;
  }
}

/** 自动、手动和整份替换共用同一条推送路径。仅在成功且期间主题未改时清掉待推标记。 */
async function pushState(profile: Profile, events: Ev[], replace = false) {
  const user = state.user && state.phase === 'user' ? state.user : null;
  const token = sessionToken;
  const themeSnap = user && dirtyThemeUser === user.username ? state.theme : undefined;
  const result = await pushRemote({ user, token }, profile, events, replace, state.ui, themeSnap);
  if (result.ok && themeSnap && state.theme === themeSnap && sessionToken === token) dirtyThemeUser = '';
  return result;
}

function schedulePush(): void {
  if (!remoteAvailable()) return;
  if (!getToken()) return; // 未登录不推；登录后由 loadData 统一补推
  if (isViewer()) return; // 只读成员只落本机；服务端 /api/state 也会 403
  if (pushTimer !== null) window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(function () {
    pushTimer = null;
    void pushState(state.profile, pushableEvents()).then(function (r) {
      if (r.ok) {
        state = { ...state, storage: 'synced', lastSync: new Date().toLocaleTimeString('zh-CN', { hour12: false }) };
        emit();
        return;
      }
      /* 开着页面时被发起人改成只读：服务端开始 403。立刻刷新账号状态，
         让界面切到只读提示条，后面的写入口由数据层挡下。 */
      if (r.status === 403) void refreshHousehold();
    });
  }, 600);
}

/** 首启：先问服务端有没有登录，再决定读不读数据。 */
let booted = false;
export async function initStore(): Promise<void> {
  if (booted) return; // StrictMode 下会重复挂载
  booted = true;
  // 应用可能跨零点仍开着：刷新真实今天，同时保留预览覆盖
  refreshDay();
  /* 上面这句只在「页面真的重新加载了」时才有效。手机上锁屏、切后台都不算
     重新加载 —— 页面可以一直开着放好几天，`today` 就一直是那一天。
     所以再挂一个监听：回到前台和每分钟各查一次日期（见 lib/daywatch.ts）。 */
  watchDay(function () {
    refreshDay();
  });

  // token 过期 / 被服务端清掉：立刻退回登录页，不留半截界面
  setUnauthorizedHandler(function () {
    sessionToken = '';
    cancelPendingPush();
    clearToken();
    state = { ...state, phase: 'anon', user: null, ready: false, syncing: false };
    emit();
  });

  // 从后台切回前台：顺手核对一次账号状态（发起人可能刚把成员改成只读/改回成员）
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && state.phase === 'user') void refreshHousehold();
    });
  }

  /* 链路校正放后台：先按上次成功的那条把第一屏发出去，探到更快的
     再静默切过去。「我的」页会显示当前走的是哪条。 */
  initApi(function () {
    emit();
  });

  const bootToken = getToken();
  const st = await fetchStatus();
  const localPref = isLocalMode();
  /* 配了远端链路却一条都连不通。注意不能用 serverAvailable 单独判断：
     纯静态预览也是 false，但那种情况下本来就没有云端，没什么好说的。 */
  const linkDown = !st.serverAvailable && lanes().length > 0;

  if (st.serverAvailable && !st.user && !localPref) {
    /* 服务端在、但没登录 = 游客。
       以前这里直接 return，全站挡在登录页；现在仍然要读本机数据 ——
       游客能看功能、看知识、看已建档的孕周，数据就在这台设备的 IndexedDB 里，
       只是写不了、也推不上去（推送要看 token，见 schedulePush）。 */
    state = {
      ...state,
      phase: 'anon',
      serverAvailable: true,
      linkDown: false,
      hasUsers: st.hasUsers,
      user: null,
      household: st.household,
      ready: false,
    };
    emit();
    await loadData(false);
    return;
  }

  if (st.user) {
    sessionToken = bootToken;
    state = {
      ...state,
      phase: 'user',
      user: st.user,
      household: st.household,
      serverAvailable: true,
      linkDown: false,
      hasUsers: true,
    };
  } else {
    state = {
      ...state,
      phase: 'local',
      user: null,
      serverAvailable: st.serverAvailable,
      linkDown: linkDown,
      hasUsers: st.hasUsers,
    };
  }
  await loadData(Boolean(st.user));
}

/**
 * 读本机 + （可选）合并远端，再决定是否回推。
 * @param withRemote 已登录才为 true；未登录/离线时只读本机 IndexedDB
 */
async function loadData(withRemote: boolean): Promise<void> {
  // 旧防抖任务属于上一个页面状态；这次重读结束后会按最新合并结果重新决定要不要推。
  cancelPendingPush();
  dirtyThemeUser = '';
  const seq = ++loadSeq;
  const startToken = sessionToken;
  const stale = function (): boolean {
    return seq !== loadSeq || sessionToken !== startToken;
  };
  let localEvents: Ev[] = [];
  let saved: Profile | null = null;
  let savedUi: UiDoc = emptyUi();
  let savedRecent: RecentDoc = emptyRecent();
  let savedTheme: ThemeDoc = emptyTheme();
  let savedBrand: BrandDoc = emptyBrand();
  let localOk = true;
  try {
    const rows = await readAll<{ key: string; value: Profile }>('profile');
    saved = rows.length ? rows[0].value : null;
    localEvents = await readAll<Ev>('events');
    const kvRows = await readAll<{ key: string; value: unknown }>('kv');
    for (let i = 0; i < kvRows.length; i++) {
      if (!kvRows[i]) continue;
      if (kvRows[i].key === 'ui') savedUi = cleanUi(kvRows[i].value);
      else if (kvRows[i].key === 'recent') savedRecent = cleanRecent(kvRows[i].value);
      else if (kvRows[i].key === 'theme') savedTheme = cleanTheme(kvRows[i].value);
      else if (kvRows[i].key === 'brand') savedBrand = cleanBrand(kvRows[i].value);
    }
  } catch (err) {
    localOk = false;
    if (err instanceof Error) console.warn('本地存储不可用，已切内存模式：' + err.message);
  }

  if (stale()) return; // 读本机期间已经换号/登出/开始了新一轮重读
  const remote = withRemote ? await pullRemote() : null;
  if (stale()) return; // 拉取期间会话失效（401）或换号：不要把旧会话的远端数据写进当前状态
  const remoteUi = remote && remote.ui ? cleanUi(remote.ui) : null;
  const remoteTheme = remote && remote.theme ? cleanTheme(remote.theme) : null;
  const username = state.user ? state.user.username : '';
  if (
    remote &&
    (remote.events.length ||
      remote.profile ||
      (remoteUi && hasUi(remoteUi)) ||
      (remoteTheme && (hasTheme(remoteTheme) || themeStamp(remoteTheme))))
  ) {
    // 服务端有数据：事件按 id 合并，档案按修改时间取新，布局/主题按账号各自取新
    const merged = mergeEvents(localEvents, remote.events);
    const profile = pickProfile(saved, remote.profile);
    let ui = remoteUi ? mergeUi(savedUi, remoteUi) : savedUi;
    const adopted = state.user ? adoptLocalUi(ui, state.user.username) : { ui: ui, changed: false };
    ui = adopted.ui;
    let theme = remoteTheme ? mergeTheme(savedTheme, remoteTheme) : savedTheme;
    const adoptedTheme = state.user
      ? adoptLocalTheme(theme, state.user.username)
      : { doc: theme, changed: false };
    theme = adoptedTheme.doc;
    const adoptedRecent = state.user
      ? adoptLocalRecent(savedRecent, state.user.username)
      : { doc: savedRecent, changed: false };
    const adoptedBrand = state.user
      ? adoptLocalBrand(savedBrand, state.user.username)
      : { doc: savedBrand, changed: false };
    // 合并结果里既有活着的也有墓碑：分开存，墓碑只进回收站，不进 events
    const split = splitTrash(merged.events);
    state = {
      ...state,
      profile: profile,
      events: split.events,
      trash: split.trash,
      ui: ui,
      recent: adoptedRecent.doc,
      theme: theme,
      brand: adoptedBrand.doc,
      ready: true,
      storage: 'synced',
      lastSync: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    };
    try {
      await write('profile', { key: 'main', value: profile });
      await writeMany(merged.events);
      await write('kv', { key: 'ui', value: ui });
      if (adoptedRecent.changed) await write('kv', { key: 'recent', value: adoptedRecent.doc });
      if (adoptedTheme.changed || themeScopeOf(theme, username).updatedAt !== themeScopeOf(savedTheme, username).updatedAt) {
        await write('kv', { key: 'theme', value: theme });
      }
      if (adoptedBrand.changed) await write('kv', { key: 'brand', value: adoptedBrand.doc });
    } catch {
      // 本地写失败不影响远端数据
    }
    if (stale()) return;
    emit();
    // 服务端还没有档案（首次登录）：只回推「已经建好的」本机档案。
    // 空档案不回推——避免把一台还没建档的设备状态覆盖到别人的档案上。
    const pushable = hasProfile(profile) || hasProfile(saved);
    const uiLocalNewer = remoteUi
      ? uiStamp(savedUi) > uiStamp(remoteUi)
      : hasUi(savedUi);
    const needPushTheme = needsThemePush(theme, remoteTheme, username);
    dirtyThemeUser = needPushTheme ? username : '';
    if (
      (pushable && (!remote.profile || profileStamp(profile) > profileStamp(remote.profile))) ||
      uiLocalNewer ||
      adopted.changed ||
      needPushTheme
    ) {
      schedulePush();
    }
    return;
  }

  // 远端为空（或没登录）：沿用本机档案；没有就保持空档案，由「建档」页来填
  const split = splitTrash(localEvents);
  const adopted0 = state.user ? adoptLocalUi(savedUi, state.user.username) : { ui: savedUi, changed: false };
  const adoptedRecent0 = state.user
    ? adoptLocalRecent(savedRecent, state.user.username)
    : { doc: savedRecent, changed: false };
  const adoptedTheme0 = state.user
    ? adoptLocalTheme(savedTheme, state.user.username)
    : { doc: savedTheme, changed: false };
  const adoptedBrand0 = state.user
    ? adoptLocalBrand(savedBrand, state.user.username)
    : { doc: savedBrand, changed: false };
  if (saved) {
    state = {
      ...state,
      profile: saved,
      events: split.events,
      trash: split.trash,
      ui: adopted0.ui,
      recent: adoptedRecent0.doc,
      theme: adoptedTheme0.doc,
      brand: adoptedBrand0.doc,
      ready: true,
      storage: localOk ? 'idb' : 'memory',
    };
  } else {
    state = {
      ...state,
      events: split.events,
      trash: split.trash,
      ui: adopted0.ui,
      recent: adoptedRecent0.doc,
      theme: adoptedTheme0.doc,
      brand: adoptedBrand0.doc,
      ready: true,
      storage: localOk ? 'idb' : 'memory',
    };
  }
  if (adopted0.changed || adoptedRecent0.changed || adoptedTheme0.changed || adoptedBrand0.changed) {
    try {
      if (adopted0.changed) await write('kv', { key: 'ui', value: adopted0.ui });
      if (adoptedRecent0.changed) await write('kv', { key: 'recent', value: adoptedRecent0.doc });
      if (adoptedTheme0.changed) await write('kv', { key: 'theme', value: adoptedTheme0.doc });
      if (adoptedBrand0.changed) await write('kv', { key: 'brand', value: adoptedBrand0.doc });
    } catch {
      // 本机写不了就留在内存里，下一次改动会再写
    }
  }
  if (stale()) return;
  emit();
  if (withRemote) {
    const needPushTheme = needsThemePush(state.theme, remoteTheme, username);
    dirtyThemeUser = needPushTheme ? username : '';
    if (hasProfile(state.profile) || hasUi(state.ui) || needPushTheme) schedulePush();
  }
}

/**
 * 手动换数据线路（「我的」页里的「换条线路」）。
 *
 * 自动降级已经能处理绝大多数情况，这个入口是留给「自动判断错了」的人：
 * 明明有 IPv6 却一直走隧道、明明在公司却先等 4 秒直连超时。
 * 换完 emit 一次，界面上的「当前线路」立刻跟上。
 */
export function switchLane(base: string): void {
  useLane(base);
  emit();
}

/**
 * 登录成功后，后台把数据往云盘推一次。
 *
 * 两个细节：
 *  · 用动态 import：archive.ts 反过来要 import 这里的 exportBackup，
 *    顶部静态引入会绕成循环依赖，运行时表现为某个模块拿到半截 exports。
 *  · 故意不 await：云盘那一段要起子进程，几十秒起步，登录界面不该等它。
 *    失败也不提示——服务端每 6 小时自己会跑一轮，这次没成下次补上。
 */
function scheduleCloudSync(): void {
  if (isViewer()) return; // 只读成员不传照片、不触发归档/云盘同步
  /* 照片也走这条后台线：登录后先把「这台设备还没传上去的」补传、
     再把清单拉回本地——不然刚换的手机打开产检节点是空相册，
     而照片其实一直在服务端。同样不 await：传图比记录慢得多。 */
  void import('./photos')
    .then((m) => m.syncPhotos(true))
    .catch(() => undefined);
  void import('./archive')
    .then((m) => m.runCloudSync())
    .catch(() => undefined);
}

/** 登录：成功即按已登录口径重新载入（本机真实预产期会被合并上去，不会丢）。 */
export async function signIn(username: string, password: string): Promise<string> {
  const r = await apiLogin(username, password, state.profile.deviceName);
  if (!r.ok || !r.data) return r.error || '登录失败';
  sessionToken = r.data.token;
  state = {
    ...state,
    phase: 'user',
    user: r.data.user,
    household: r.data.household,
    serverAvailable: true,
    hasUsers: true,
    ready: false,
    /* 登录这一步已经完成，剩下的是「取家里的数据」——两件事，
       分开告诉界面，别让按钮一直写着「处理中…」。 */
    pulling: true,
  };
  emit();
  /* 不 await：登录成功的那一刻就把界面交出去。
     以前这里 await loadData(true)，而拉全量数据要试两条链路、每条 20 秒，
     最坏能站着等四十多秒，屏幕上只有一行静止的「正在读取本机数据…」。
     用户看到的就是「登录成功后卡死」——其实密码是对的。 */
  void loadData(true)
    .then(function () {
      state = { ...state, pulling: false };
      emit();
      scheduleCloudSync();
    })
    .catch(function () {
      state = { ...state, pulling: false };
      emit();
    });
  return '';
}

/**
 * 「先进入」：取数据还没回来时让人能先进界面看本机的部分。
 *
 * 不能因为网络差就把人锁在等待页 —— 后台的 loadData 还在跑，
 * 它回来照样会 seedReady 并 emit，届时数据自己会补上。
 */
export function skipWaiting(): void {
  if (state.ready) return;
  state = { ...state, ready: true, pulling: false };
  emit();
}

/**
 * 「再试一次」：重新拉一遍家里的数据。
 *
 * 新设备上没有本机档案时，唯一的数据来源就是服务端那一份 ——
 * 这时候给「先进入」等于把人送到建档页，很可能顺手建出第二份档案。
 * 所以那种情况给的是「重试」，而不是「先进入」。
 */
export function retryPull(): void {
  /* 故意不判 state.pulling：按钮出现的那一刻，前一次拉取多半还挂在链路上
     （它正是让人觉得「卡住了」的原因）。判了就等于「按了没反应」。
     两次并发不会有副作用——loadData 是幂等的，后到的那次照样按 id 合并。 */
  state = { ...state, pulling: true, ready: false };
  emit();
  void loadData(true)
    .then(function () {
      state = { ...state, pulling: false };
      emit();
      scheduleCloudSync();
    })
    .catch(function () {
      state = { ...state, pulling: false };
      emit();
    });
}

/** 注册：首个账号自动成为发起人（owner），后续账号必须带 6 位邀请码。 */
export async function signUp(input: {
  username: string;
  password: string;
  displayName: string;
  invite: string;
  regCode: string;
}): Promise<string> {
  const r = await apiRegister({
    username: input.username,
    password: input.password,
    displayName: input.displayName,
    invite: input.invite,
    regCode: input.regCode,
    device: state.profile.deviceName,
  });
  if (!r.ok || !r.data) return r.error || '创建失败';
  sessionToken = r.data.token;
  state = {
    ...state,
    phase: 'user',
    user: r.data.user,
    household: r.data.household,
    serverAvailable: true,
    hasUsers: true,
    ready: false,
    pulling: true,
  };
  emit();
  /* 和登录同一条口径：创建这一步成了就先交界面，取数据放后台。 */
  void loadData(true)
    .then(function () {
      state = { ...state, pulling: false };
      emit();
      scheduleCloudSync();
    })
    .catch(function () {
      state = { ...state, pulling: false };
      emit();
    });
  return '';
}

/** 退出登录：只清 token，本机 IndexedDB 留着（同一家庭换人登录还能合并回来）。
 *  退出后落到游客态 —— 这台设备上已有的记录仍然看得到，但一条也改不了，
 *  也不会再往任何一个家推数据（推送要 token）。 */
export async function signOut(): Promise<void> {
  sessionToken = '';
  cancelPendingPush();
  try {
    await apiLogout();
  } catch {
    // 离线也能退：本地 token 一定要清
  }
  clearToken();
  state = {
    ...state,
    phase: 'anon',
    user: null,
    household: null,
    ready: false,
    syncing: false,
    lastSync: '',
  };
  emit();
  await loadData(false);
}

/** 显式选择「仅本机使用」：数据不进服务端，也不受登录限制。 */
export async function useOfflineMode(): Promise<void> {
  sessionToken = '';
  enterLocalMode();
  clearToken();
  state = { ...state, phase: 'local', user: null, household: null, ready: false };
  emit();
  await loadData(false);
}

/** 从本机模式回到游客态（想重新用账号时）。本机数据照样读出来，只是写不了。 */
export async function backToLogin(): Promise<void> {
  leaveLocalMode();
  state = { ...state, phase: 'anon', ready: false, user: null };
  emit();
  await loadData(false);
}

/** 协作页用：重新拉一次家庭成员与数据概况 */
export async function refreshHousehold(): Promise<void> {
  const token = getToken();
  if (!token) return;
  const st = await fetchStatus();
  if (!st.serverAvailable || token !== sessionToken || token !== getToken()) return;
  state = {
    ...state,
    user: st.user || state.user,
    household: st.household || state.household,
    hasUsers: st.hasUsers,
  };
  emit();
}


/** 手动立即同步：拉取远端合并，再推送本地。未登录时只提示不可用，不发请求。 */
export async function syncNow(): Promise<void> {
  const startToken = sessionToken;
  if (!startToken || !getToken() || !remoteAvailable()) return;
  const startUser = state.user ? state.user.username : '';
  const stale = function (): boolean {
    return (
      sessionToken !== startToken ||
      getToken() !== startToken ||
      (state.user ? state.user.username : '') !== startUser
    );
  };
  state = { ...state, syncing: true };
  emit();
  const remote = await pullRemote();
  if (stale()) {
    // 拉取期间 401 或会话已切换：不再合并、不推送，只把同步中的状态收回来
    state = { ...state, syncing: false };
    emit();
    return;
  }
  const remoteUi = remote && remote.ui ? cleanUi(remote.ui) : null;
  const remoteTheme = remote && remote.theme ? cleanTheme(remote.theme) : null;
  if (
    remote &&
    (remote.events.length ||
      remote.profile ||
      (remoteUi && hasUi(remoteUi)) ||
      (remoteTheme && (hasTheme(remoteTheme) || themeStamp(remoteTheme))))
  ) {
    // 本地参与合并的必须是「活着的 + 墓碑」：只拿活着的去比，
    // 远端那条旧的活记录会因为本地没有对手而胜出，删掉的又回来了
    const merged = mergeEvents(pushableEvents(), remote.events);
    const split = splitTrash(merged.events);
    const ui = remoteUi ? mergeUi(state.ui, remoteUi) : state.ui;
    let theme = remoteTheme ? mergeTheme(state.theme, remoteTheme) : state.theme;
    const adoptedTheme = state.user
      ? adoptLocalTheme(theme, state.user.username)
      : { doc: theme, changed: false };
    theme = adoptedTheme.doc;
    state = {
      ...state,
      events: split.events,
      trash: split.trash,
      profile: pickProfile(state.profile, remote.profile),
      ui: ui,
      theme: theme,
    };
    try {
      await writeMany(merged.events);
      await write('profile', { key: 'main', value: state.profile });
      await write('kv', { key: 'ui', value: ui });
      if (remoteTheme || adoptedTheme.changed) await write('kv', { key: 'theme', value: theme });
    } catch {
      // 忽略
    }
  }
  if (stale()) {
    state = { ...state, syncing: false };
    emit();
    return;
  }
  /* 本机主题比远端新（或者远端还没有）才把 theme 带上去 */
  const username = state.user ? state.user.username : '';
  const needPushTheme = needsThemePush(state.theme, remoteTheme, username);
  dirtyThemeUser = !isViewer() && needPushTheme ? username : '';
  /* 只读成员只拉不推：上面的合并已经把远端最新拿到本地，推也只会 403 */
  if (!isViewer()) {
    await pushState(state.profile, pushableEvents());
  }
  if (stale()) {
    state = { ...state, syncing: false };
    emit();
    return;
  }
  state = {
    ...state,
    syncing: false,
    storage: 'synced',
    lastSync: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
  };
  emit();
}

export async function updateProfile(patch: Partial<Profile>): Promise<void> {
  /* 档案也是数据：游客改不了 —— 改完推不上去，下次登录会被远端覆盖，
     用户看到的就是「我明明改过，怎么又变回去了」。 */
  if (blockWrite('修改档案')) return;
  const next = { ...state.profile, ...patch, updatedAt: new Date().toISOString() };
  state = { ...state, profile: next };
  emit();
  if (state.storage === 'idb') await write('profile', { key: 'main', value: next });
  schedulePush();
}

/* ---------------- 界面布局配置（阶段默认 → 角色模板 → 家庭 → 个人） ---------------- */

type LayoutScope = 'user' | 'family';

function layoutUserKey(): string {
  return state.user ? state.user.username : '_local';
}

function layoutScopeAllowed(scope: LayoutScope): boolean {
  if (scope === 'family') return Boolean(state.user && state.user.role === 'owner' && state.phase === 'user');
  return true;
}

async function commitUi(next: UiDoc): Promise<void> {
  const clean = cleanUi(next);
  state = { ...state, ui: clean };
  emit();
  try {
    await write('kv', { key: 'ui', value: clean });
  } catch {
    // 本机写不进去就留在内存里，联网后照常随推送上报
  }
  /* 只读成员只落本机（schedulePush 会跳过），改回成员后自然接着推 */
  schedulePush();
}

/**
 * 界面布局属于「这台设备怎么摆」，只读成员也可以调自己的显隐/排序（只落本机，
 * 不会推成记录）；但家里共享布局仍只允许发起人写（layoutScopeAllowed 再拦一次）。
 */
function blockLayoutWrite(what: string): boolean {
  if (isViewer()) return false;
  return blockWrite(what);
}

/** 切换角色模板（个人）：换模板会清掉这个账号之前的逐项显隐/排序/分组顺序，否则模板看不出效果；底栏槽位保留 */
export async function setLayoutRole(role: RoleKey): Promise<void> {
  if (blockLayoutWrite('切换界面模板')) return;
  const key = layoutUserKey();
  const cur = state.ui.users[key];
  const now = new Date().toISOString();
  const nextUser = {
    role: role,
    overrides: {},
    ...(cur && cur.nav ? { nav: cur.nav } : {}),
    updatedAt: now,
    by: state.user ? state.user.username : undefined,
  };
  await commitUi({ ...state.ui, users: { ...state.ui.users, [key]: nextUser } });
}

/** 单个入口显隐。scope=family 仅家庭发起人可用（改的是全家默认，个人仍可再覆盖） */
export async function setLayoutVisible(
  id: string,
  visible: boolean,
  scope: LayoutScope = 'user'
): Promise<void> {
  if (blockLayoutWrite('调整界面入口')) return;
  if (!layoutScopeAllowed(scope)) return;
  const now = new Date().toISOString();
  if (scope === 'family') {
    const overrides: Record<string, LayoutOverride> = { ...state.ui.family.overrides };
    overrides[id] = { ...(overrides[id] || {}), visible: visible };
    await commitUi({
      ...state.ui,
      family: { ...state.ui.family, overrides: overrides, updatedAt: now, by: state.user ? state.user.username : undefined },
    });
    return;
  }
  const key = layoutUserKey();
  const cur = state.ui.users[key] || { role: 'general' as RoleKey, overrides: {}, updatedAt: '' };
  const overrides: Record<string, LayoutOverride> = { ...cur.overrides };
  overrides[id] = { ...(overrides[id] || {}), visible: visible };
  await commitUi({
    ...state.ui,
    users: {
      ...state.ui.users,
      [key]: { ...cur, overrides: overrides, updatedAt: now, by: state.user ? state.user.username : undefined },
    },
  });
}

/** 整组重排：ids 是这一组调整后的完整顺序，按 0,10,20… 写成 order */
export async function setLayoutOrder(ids: string[], scope: LayoutScope = 'user'): Promise<void> {
  if (blockLayoutWrite('调整入口顺序')) return;
  if (!layoutScopeAllowed(scope)) return;
  const now = new Date().toISOString();
  if (scope === 'family') {
    const overrides: Record<string, LayoutOverride> = { ...state.ui.family.overrides };
    for (let i = 0; i < ids.length; i++) {
      overrides[ids[i]] = { ...(overrides[ids[i]] || {}), order: i * 10 };
    }
    await commitUi({
      ...state.ui,
      family: { ...state.ui.family, overrides: overrides, updatedAt: now, by: state.user ? state.user.username : undefined },
    });
    return;
  }
  const key = layoutUserKey();
  const cur = state.ui.users[key] || { role: 'general' as RoleKey, overrides: {}, updatedAt: '' };
  const overrides: Record<string, LayoutOverride> = { ...cur.overrides };
  for (let i = 0; i < ids.length; i++) {
    overrides[ids[i]] = { ...(overrides[ids[i]] || {}), order: i * 10 };
  }
  await commitUi({
    ...state.ui,
    users: {
      ...state.ui.users,
      [key]: { ...cur, overrides: overrides, updatedAt: now, by: state.user ? state.user.username : undefined },
    },
  });
}

/** 调整大分类（分组）顺序：ids 是 9 个可拖动分组的新顺序（完整排列） */
export async function setLayoutGroupOrder(ids: LayoutGroup[], scope: LayoutScope = 'user'): Promise<void> {
  if (blockLayoutWrite('调整分组顺序')) return;
  if (!layoutScopeAllowed(scope)) return;
  const now = new Date().toISOString();
  const by = state.user ? state.user.username : undefined;
  const groups = cleanGroups(ids);
  if (scope === 'family') {
    const cur = state.ui.family;
    const nextFamily = groups
      ? { overrides: cur.overrides, groups: groups, updatedAt: now, by: by }
      : { overrides: cur.overrides, updatedAt: now, by: by };
    await commitUi({ ...state.ui, family: nextFamily });
    return;
  }
  const key = layoutUserKey();
  const cur = state.ui.users[key] || { role: 'general' as RoleKey, overrides: {}, updatedAt: '' };
  const nextUser = groups
    ? { ...cur, groups: groups, updatedAt: now, by: by }
    : { role: cur.role, overrides: cur.overrides, updatedAt: now, by: by };
  await commitUi({ ...state.ui, users: { ...state.ui.users, [key]: nextUser } });
}

/** 底部导航槽位（个人 / 家庭）：ids 是 2–5 个候选 id 的完整顺序；非法输入直接忽略 */
export async function setNav(ids: string[], scope: LayoutScope = 'user'): Promise<void> {
  if (blockLayoutWrite('调整底部导航')) return;
  if (!layoutScopeAllowed(scope)) return;
  const nav = cleanNav(ids);
  if (!nav) return;
  const now = new Date().toISOString();
  const by = state.user ? state.user.username : undefined;
  if (scope === 'family') {
    await commitUi({ ...state.ui, family: { ...state.ui.family, nav: nav, updatedAt: now, by: by } });
    return;
  }
  const key = layoutUserKey();
  const cur = state.ui.users[key] || { role: 'general' as RoleKey, overrides: {}, updatedAt: '' };
  await commitUi({
    ...state.ui,
    users: { ...state.ui.users, [key]: { ...cur, nav: nav, updatedAt: now, by: by } },
  });
}

/** 底部导航回到默认四格（个人回落家庭 / 家庭回落内置默认），不动显隐与分组顺序 */
export async function resetNav(scope: LayoutScope = 'user'): Promise<void> {
  if (blockLayoutWrite('恢复默认底部导航')) return;
  if (!layoutScopeAllowed(scope)) return;
  const now = new Date().toISOString();
  const by = state.user ? state.user.username : undefined;
  if (scope === 'family') {
    const cur = state.ui.family;
    const nextFamily = cur.groups
      ? { overrides: cur.overrides, groups: cur.groups, updatedAt: now, by: by }
      : { overrides: cur.overrides, updatedAt: now, by: by };
    await commitUi({ ...state.ui, family: nextFamily });
    return;
  }
  const key = layoutUserKey();
  const cur = state.ui.users[key] || { role: 'general' as RoleKey, overrides: {}, updatedAt: '' };
  const nextUser = cur.groups
    ? { role: cur.role, overrides: cur.overrides, groups: cur.groups, updatedAt: now, by: by }
    : { role: cur.role, overrides: cur.overrides, updatedAt: now, by: by };
  await commitUi({ ...state.ui, users: { ...state.ui.users, [key]: nextUser } });
}

/** 恢复默认：个人范围连角色模板一并回到「通用」（底栏槽位也回默认）；家庭范围只清家庭覆盖 */
export async function resetLayout(scope: LayoutScope = 'user'): Promise<void> {
  if (blockLayoutWrite('恢复默认布局')) return;
  if (!layoutScopeAllowed(scope)) return;
  const now = new Date().toISOString();
  const by = state.user ? state.user.username : undefined;
  if (scope === 'family') {
    await commitUi({ ...state.ui, family: { overrides: {}, updatedAt: now, by: by } });
    return;
  }
  const key = layoutUserKey();
  await commitUi({
    ...state.ui,
    users: {
      ...state.ui.users,
      [key]: { role: 'general', overrides: {}, updatedAt: now, by: by },
    },
  });
  // 「恢复默认」也要把最近使用优先关掉，否则首页/侧栏仍不是默认顺序；使用记录保留
  await commitRecent(setRecentFirstDoc(state.recent, currentRecentKey(), false));
}

/* ---------------- 最近使用（按账号记在本机，不推云端） ---------------- */

const EMPTY_RECENT_IDS: string[] = [];

function currentRecentKey(): string {
  return recentUserKey(state.user ? state.user.username : '');
}

async function commitRecent(next: RecentDoc): Promise<void> {
  if (next === state.recent) return;
  const clean = cleanRecent(next);
  state = { ...state, recent: clean };
  emit();
  try {
    await write('kv', { key: 'recent', value: clean });
  } catch {
    // 本机写不进去就留在内存里
  }
}

/** 当前账号在这台设备上的最近使用入口 id（最新在前）；没有时返回稳定的空数组 */
export function recentIdsFor(s: AppState): string[] {
  const sc = recentScopeOf(s.recent, recentUserKey(s.user ? s.user.username : ''));
  return sc.ids.length ? sc.ids : EMPTY_RECENT_IDS;
}

/** 当前账号是否开启了「最近使用优先」 */
export function recentFirstFor(s: AppState): boolean {
  return Boolean(recentScopeOf(s.recent, recentUserKey(s.user ? s.user.username : '')).first);
}

/** 记一次入口访问：浏览记录，不拦游客/只读；只写本机 kv，不走推送 */
export async function markRecent(id: string): Promise<void> {
  const next = visitRecent(state.recent, currentRecentKey(), id);
  if (next === state.recent) return;
  await commitRecent(next);
}

/** 个人开关：最近使用优先（只影响当前账号在首页/侧栏的先后） */
export async function setRecentFirst(on: boolean): Promise<void> {
  if (blockLayoutWrite('调整排序方式')) return;
  const next = setRecentFirstDoc(state.recent, currentRecentKey(), on);
  if (next === state.recent) return;
  await commitRecent(next);
}

/** 清掉当前账号的最近使用记录（开关状态不动） */
export async function clearRecent(): Promise<void> {
  if (blockLayoutWrite('清除最近使用记录')) return;
  const next = clearRecentOf(state.recent, currentRecentKey());
  if (next === state.recent) return;
  await commitRecent(next);
}

/* ---------------- 主题与背景（按账号同步：本机存一份，登录后随 /api/state 合并） ---------------- */

function currentThemeKey(): string {
  return themeUserKey(state.user ? state.user.username : '');
}

/** 当前账号的主题设置；没有条目时返回空对象（= 默认主题） */
export function themeFor(s: AppState): ThemeScope {
  const key = themeUserKey(s.user ? s.user.username : '');
  return themeScopeOf(s.theme, key);
}

async function commitTheme(next: ThemeDoc): Promise<void> {
  const clean = cleanTheme(next);
  state = { ...state, theme: clean };
  dirtyThemeUser = state.user && !isViewer() ? state.user.username : '';
  emit();
  try {
    await write('kv', { key: 'theme', value: clean });
  } catch {
    // 本机写不进去就先留在内存里，联网后照常随推送上报
  }
  /* 只读成员只落本机（schedulePush 会跳过），改回成员后自然接着推 */
  schedulePush();
}

/**
 * 改当前账号的主题：只传要改的字段。
 * 每次改动都盖一个新的 updatedAt，跨设备按它取新；全改回默认也留一条带时间戳的空条目，
 * 这样「恢复默认」也能同步到别的设备。
 * 只读成员也能改自己的（只落本机、不推送），与「界面布局」同一口径（blockLayoutWrite）。
 */
export async function setTheme(patch: Partial<ThemeScope>): Promise<boolean> {
  if (blockLayoutWrite('调整主题')) return false;
  const key = currentThemeKey();
  const cur = themeScopeOf(state.theme, key);
  const now = new Date().toISOString();
  const by = state.user ? state.user.username : undefined;
  const cleaned = cleanThemeScope({ ...cur, ...patch });
  const entry: ThemeScope = isDefaultTheme(cleaned)
    ? { updatedAt: now, by: by }
    : { ...cleaned, updatedAt: now, by: by };
  await commitTheme({ users: { ...state.theme.users, [key]: entry } });
  return true;
}

/** 恢复默认主题：清掉当前账号的背景色、主色、背景图（留时间戳墓碑，好把别的设备也清回默认） */
export async function resetTheme(): Promise<boolean> {
  if (blockLayoutWrite('恢复默认主题')) return false;
  const key = currentThemeKey();
  if (!state.theme.users[key]) return true;
  const now = new Date().toISOString();
  const by = state.user ? state.user.username : undefined;
  await commitTheme({ users: { ...state.theme.users, [key]: { updatedAt: now, by: by } } });
  return true;
}

/* ---------------- 名称与图标（按账号记在本机，不推云端） ---------------- */

function currentBrandKey(): string {
  return brandUserKey(state.user ? state.user.username : '');
}

/** 当前账号在这台设备上的名称与图标设置；没有条目时返回空对象（= 默认「暖橙育儿台」+「育」） */
export function brandFor(s: AppState): BrandScope {
  const key = brandUserKey(s.user ? s.user.username : '');
  return brandScopeOf(s.brand, key);
}

async function commitBrand(next: BrandDoc): Promise<void> {
  const clean = cleanBrand(next);
  state = { ...state, brand: clean };
  emit();
  try {
    await write('kv', { key: 'brand', value: clean });
  } catch {
    // 本机写不进去就先留在内存里
  }
}

/**
 * 改当前账号的名称与图标：只传要改的字段。
 * 只读成员也能改自己的（只落本机、不推送），与主题 / 界面布局同一口径（blockLayoutWrite）。
 */
export async function setBrand(patch: Partial<BrandScope>): Promise<boolean> {
  if (blockLayoutWrite('调整名称与图标')) return false;
  const key = currentBrandKey();
  const cur = brandScopeOf(state.brand, key);
  const next = cleanBrandScope({ ...cur, ...patch });
  const users: Record<string, BrandScope> = { ...state.brand.users };
  if (isDefaultBrand(next)) delete users[key];
  else users[key] = next;
  await commitBrand({ users: users });
  return true;
}

/** 恢复默认名称与图标：删掉当前账号的整套设置（名称与图标一起清） */
export async function resetBrand(): Promise<boolean> {
  if (blockLayoutWrite('恢复默认名称与图标')) return false;
  const key = currentBrandKey();
  if (!state.brand.users[key]) return true;
  const users: Record<string, BrandScope> = { ...state.brand.users };
  delete users[key];
  await commitBrand({ users: users });
  return true;
}

/** 档案修改时间戳；旧数据无该字段时视为最早 */
function profileStamp(p: Profile | null | undefined): number {
  const t = p && p.updatedAt ? new Date(p.updatedAt).getTime() : 0;
  return isFinite(t) ? t : 0;
}

/**
 * 跨设备档案取舍：谁的修改更新就用谁。
 * 时间戳相同（含双方都是旧数据）时以远端为准，保持既有行为。
 */
export function pickProfile(local: Profile | null, remote: Profile | null): Profile {
  if (!remote) return local || defaultProfile();
  if (!local) return remote;
  return profileStamp(remote) >= profileStamp(local) ? remote : local;
}

/**
 * 造一条新事件（不入库、不通知订阅者）。
 *
 * 抽出来是给批量导入用的：导入几十条账时逐条 emit，React 要重渲染几十遍、
 * IndexedDB 也开几十个事务，界面上表现为「保存中…」闪个不停。
 * 造对象这步没有副作用，可以一次造一批、一次写进去。
 */
function buildEvent(
  type: string,
  payload: Record<string, unknown>,
  at?: string,
  note?: string,
  endAt?: string
): Ev {
  const now = new Date().toISOString();
  return {
    id: makeId(),
    type,
    at: at || state.realToday,
    endAt: endAt,
    payload,
    note,
    source: 'manual',
    createdAt: now,
    updatedAt: now,
    deviceId: state.profile.deviceName,
    // 双亲协作：谁写的先在本机署名，服务端只在缺失时补，不覆盖
    by: state.user ? state.user.username : undefined,
    byAt: state.user ? now : undefined,
    /* 只有登记过第二个宝宝才写 babyId。单宝宝家庭留空，
       这样旧记录、旧备份、另一台设备的数据都不需要迁移就能继续合并。 */
    babyId: state.profile.babies && state.profile.babies.length > 1 ? state.profile.activeBabyId : undefined,
  };
}

/**
 * 新增一条事件。
 * @param endAt 结束时刻（ISO）。宫缩记录要用它算「间隔」——只存开始时间的话，
 *              下一次宫缩永远算不出跟上一次隔了多久。
 */
export async function addEvent(
  type: string,
  payload: Record<string, unknown>,
  at?: string,
  note?: string,
  endAt?: string
): Promise<Ev> {
  const ev = buildEvent(type, payload, at, note, endAt);
  /* 游客挡在这里：界面会弹一次说明，库里一条都不多加。
     返回的这条对象没有 id、也没进 events —— 调用方拿它算数会得到「空」，不会误以为写成功了。 */
  if (blockWrite('记录')) return { ...ev, id: '' };
  state = { ...state, events: state.events.concat([ev]) };
  emit();
  if (state.storage === 'idb') {
    try {
      await write('events', ev);
    } catch (e) {
      /* 落库失败就把刚乐观加进去的这条撤回：调用方会保留输入并提示重试，
         不撤回的话重试会再 addEvent 一次，内存里留下两条同样的记录。 */
      state = {
        ...state,
        events: state.events.filter(function (x) {
          return x.id !== ev.id;
        }),
      };
      emit();
      throw e;
    }
  }
  schedulePush();
  return ev;
}

/**
 * 改一条已有的事件（原地覆盖，id 不变）。
 *
 * 为什么是原地改而不是「删一条 + 写一条」：体检录错一个数、账记错一个金额，
 * 用户心里改的还是同一条记录。换成新 id 会让它在时间轴、回收站、另一台设备的合并里
 * 都变成另一件事（mergeEvents 按 id 认人），「这条改过了」也就无从判断。
 * 同步靠 updatedAt：比对方新的那条胜出。
 */
export async function updateEvent(id: string, patch: Partial<Ev>): Promise<boolean> {
  const found = state.events.filter(function (e) {
    return e.id === id;
  })[0];
  if (!found) return false;
  if (blockWrite('修改记录')) return false;
  const next: Ev = {
    ...found,
    ...patch,
    id: found.id,
    updatedAt: new Date().toISOString(),
  };
  state = {
    ...state,
    events: state.events.map(function (e) {
      return e.id === id ? next : e;
    }),
  };
  emit();
  if (state.storage === 'idb') await write('events', next);
  schedulePush();
  return true;
}

export async function toggleNodeDone(nodeId: string): Promise<void> {
  if (blockWrite('产检节点')) return;
  const found = state.events.filter(function (e) {
    return e.type === 'node_done' && e.payload && e.payload.nodeId === nodeId;
  })[0];
  if (found) {
    const next = state.events.filter(function (e) {
      return e.id !== found.id;
    });
    const now = new Date().toISOString();
    const tomb: Ev = { ...found, deletedAt: now, updatedAt: now };
    state = { ...state, events: next, trash: addTombstone(state.trash, tomb) };
    emit();
    if (state.storage === 'idb') {
      await write('events', tomb);
    }
    schedulePush();
    return;
  }
  await addEvent('node_done', { nodeId: nodeId });
}

/**
 * 软删一条事件：内存里摘掉，落库时只打 deletedAt 标记（与「节点未完成」同口径）。
 * 体征录错一个数不该让整张图留个错点，但也不该真删——云端另一台设备还得知道它被撤销了。
 */
export async function deleteEvent(id: string): Promise<void> {
  if (blockWrite('删除记录')) return;
  const found = state.events.filter(function (e) {
    return e.id === id;
  })[0];
  if (!found) return;
  const now = new Date().toISOString();
  const tomb: Ev = { ...found, deletedAt: now, updatedAt: now };
  const next = state.events.filter(function (e) {
    return e.id !== id;
  });
  // 同一条墓碑进回收站：刷新后还能恢复，推送时也带上（见 pushableEvents）
  state = { ...state, events: next, trash: addTombstone(state.trash, tomb) };
  emit();
  if (state.storage === 'idb') {
    await write('events', tomb);
  }
  schedulePush();
}

/**
 * 从回收站恢复一条：拿掉 `deletedAt`，放回 events。
 *
 * 恢复不是「再写一条新的」——id、at、createdAt 全部保留，所以恢复回来的记录
 * 在时间轴上还落在原来那天，不会被挪到「今天」；重复 id 也就不会出现两份。
 */
export async function restoreEvent(id: string): Promise<void> {
  if (blockWrite('恢复记录')) return;
  const found = state.trash.filter(function (e) {
    return e.id === id;
  })[0];
  if (!found) return;
  const now = new Date().toISOString();
  const back: Ev = { ...found, deletedAt: undefined, updatedAt: now };
  state = {
    ...state,
    events: state.events.concat([back]),
    trash: removeTombstone(state.trash, id),
  };
  emit();
  if (state.storage === 'idb') {
    // 用 delete 语义覆盖写入：`deletedAt: undefined` 被 JSON 丢掉后就是一条干净记录
    await write('events', back);
  }
  schedulePush();
}

/**
 * 永久删除一条：从库里真删，不是打标记。
 *
 * 和「撤销」是两件不同的事——撤销只是把记录标成墓碑，30 天内随手能拿回来；
 * 永久删除不可逆，所以界面上必须两段式确认，而且只作用于已经在回收站里的东西。
 * 返回是否真的删掉了（找不到就返回 false，界面据此显示「已经删过了」）。
 */
export async function purgeEvent(id: string): Promise<boolean> {
  const n = await purgeIds([id]);
  return n > 0;
}

/** 清空回收站：把列出来的这些一次删掉；活着的记录一条都不动 */
export async function purgeTrash(ids: string[]): Promise<number> {
  return purgeIds(ids);
}

async function purgeIds(ids: string[]): Promise<number> {
  if (blockWrite('彻底删除')) return 0;
  const want: Record<string, boolean> = {};
  for (let i = 0; i < ids.length; i++) want[ids[i]] = true;
  const first = state.trash.filter(function (e) { return want[e.id]; });
  if (!first.length) return 0;

  /* 1. 先跟服务端对一次：下面推送要用 replace 模式（merge 模式下服务端那条还在，
        下次拉全量又回来），而 replace 是「拿我这边的列表覆盖你」——
        不先合并，别的设备刚写的记录会被这次覆盖抹掉。 */
  if (getToken() && remoteAvailable()) {
    const remote = await pullRemote();
    if (remote && remote.events.length) {
      const merged = mergeEvents(pushableEvents(), remote.events);
      const split = splitTrash(merged.events);
      state = {
        ...state,
        events: split.events,
        trash: split.trash,
        profile: pickProfile(state.profile, remote.profile),
      };
      emit();
    }
  }

  /* 2. 内存和库里一起清干净。
        合并之后同 id 有可能又变成「活记录」（另一台设备在删除之后改过它），
        所以 events 那边也按 id 剔一遍，别只清 trash。 */
  state = {
    ...state,
    events: state.events.filter(function (e) { return !want[e.id]; }),
    trash: state.trash.filter(function (e) { return !want[e.id]; }),
  };
  emit();
  if (state.storage === 'idb') {
    for (let i = 0; i < ids.length; i++) {
      try {
        await del('events', ids[i]);
      } catch {
        // 删不掉就先留着：库里还有墓碑，下次再点一次仍能删
      }
    }
  }

  /* 3. 必须推一次。墓碑在本地已经没了，服务端却还留着那条——
        别的设备下次一拉，这个「已经彻底删掉」的记录就又回来了。 */
  if (getToken() && remoteAvailable()) {
    await pushState(state.profile, pushableEvents(), true);
  }
  return first.length;
}

export function doneNodeIds(): string[] {
  return state.events
    .filter(function (e) {
      return e.type === 'node_done' && e.payload && typeof e.payload.nodeId === 'string';
    })
    .map(function (e) {
      return e.payload.nodeId as string;
    });
}

/** 一条产检预约。time 允许为空（只记得哪天去），place 允许为空。 */
export interface Appt {
  nodeId: string;
  date: string;
  time: string;
  place: string;
}

/**
 * 产检预约表：每个节点一条，取最近写入的那条。
 *
 * 为什么用事件而不是直接改 Profile：
 *  - 预约会被改期、被取消，需要留下「谁在什么时候改的」；Profile 是最终态，改了就没了。
 *  - 取消不软删除，而是再写一条 date 为空的事件。这样「取消」本身也是一个可以被
 *    同步到另一半手机上的事实；只删本地那条的话，对方设备下次拉全量会把旧预约带回来。
 *  - at 记的是预约当天（不是录入当天），时间轴上它就落在该去的那个位置，
 *    而不是堆在「今天」把真实记录挤下去。
 */
export function appointmentsOf(): Record<string, Appt> {
  const best: Record<string, Ev> = {};
  state.events.forEach(function (e) {
    if (e.type !== 'check_appt' || e.deletedAt) return;
    if (!e.payload || typeof e.payload.nodeId !== 'string') return;
    const id = e.payload.nodeId as string;
    const prev = best[id];
    if (!prev || String(e.createdAt || e.at) >= String(prev.createdAt || prev.at)) best[id] = e;
  });
  const out: Record<string, Appt> = {};
  Object.keys(best).forEach(function (id) {
    const p = best[id].payload;
    const date = String(p.date || '');
    if (!date) return;
    out[id] = { nodeId: id, date: date, time: String(p.time || ''), place: String(p.place || '') };
  });
  return out;
}

export async function setAppointment(nodeId: string, date: string, time: string, place: string): Promise<void> {
  await addEvent('check_appt', { nodeId: nodeId, date: date, time: time, place: place }, date || state.realToday);
}

export async function clearAppointment(nodeId: string): Promise<void> {
  await addEvent('check_appt', { nodeId: nodeId, date: '', time: '', place: '' }, state.realToday);
}

/* ---------- 产检花费 ---------- */

/**
 * 所有花费（按日期升序）。口径在 lib/fee.ts：
 * 金额是整数分，已删除的不算，缺项目名或金额的脏数据也不进汇总。
 */
export function feesOf(): FeeRec[] {
  const out: FeeRec[] = [];
  state.events.forEach(function (e) {
    if (e.type !== 'check_fee' || e.deletedAt) return;
    if (!belongsToActiveBaby(e)) return;
    const f = feeOfEvent(e);
    if (f) out.push(f);
  });
  return out.sort(function (a, b) {
    return a.at < b.at ? -1 : a.at > b.at ? 1 : 0;
  });
}

export interface FeeInput {
  /** 花出去的那天，不是录入那天 */
  at: string;
  nodeId?: string;
  item: string;
  amountFen: number;
  category: string;
  pay: string;
  note?: string;
  /**
   * 其中医保统筹 / 商保付掉的部分（整数分）。不填就是 0，整笔按 `pay` 那个渠道算。
   * 表格导入和「一张单子统筹出一半」的场景才用它；手记一笔通常不用管。
   */
  insFen?: number;
}

export async function addFee(input: FeeInput): Promise<Ev | null> {
  /* 门禁放在最外层：addEvent 里也有一条，但那一条只能说「记录」，
     说不出「花费记账」。先在这里挡掉，提示语才对得上用户点的那颗按钮。 */
  if (blockWrite('花费记账')) return null;
  return addEvent(
    'check_fee',
    {
      nodeId: input.nodeId || '',
      item: input.item,
      amountFen: input.amountFen,
      category: input.category,
      pay: input.pay,
      insFen: input.insFen && input.insFen > 0 ? Math.min(input.insFen, input.amountFen) : 0,
    },
    input.at || state.realToday,
    input.note || ''
  );
}

/**
 * 批量导入花费：一次写入。
 *
 * 为什么不让调用方循环 `addFee`：导入几十条时每条都 emit + 开一个 IndexedDB 事务，
 * 界面会在「保存中…」和结果之间来回闪，手机上看像卡死了。这里造完一批、一次落库、
 * 一次通知，中间没有半成品状态。
 *
 * 返回真正写进去的条数（金额或项目名不成立的会被跳过），调用方用它报「导入 N 笔」。
 */
export async function importFees(list: FeeInput[]): Promise<number> {
  if (!list || !list.length) return 0;
  /* 门禁在最前面：游客点导入，一条都不进库，提示条由 WriteGate 统一弹 */
  if (blockWrite('导入花费')) return 0;
  const made: Ev[] = [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const fen = Number(r.amountFen);
    const item = String(r.item || '').trim();
    /* 项目名和金额是汇总的唯一依据：缺一样这条就不进库，否则「总花费」里会多出一笔
       看不出是什么的钱，用户翻明细也找不到是哪笔 */
    if (!item || !isFinite(fen) || fen <= 0) continue;
    const amountFen = Math.round(fen);
    const ins = Number(r.insFen);
    made.push(
      buildEvent(
        'check_fee',
        {
          nodeId: r.nodeId || '',
          item: item,
          amountFen: amountFen,
          category: r.category || '其他',
          pay: r.pay || '其他',
          insFen: isFinite(ins) && ins > 0 ? Math.min(Math.round(ins), amountFen) : 0,
        },
        r.at || state.realToday,
        r.note || ''
      )
    );
  }
  if (!made.length) return 0;
  state = { ...state, events: state.events.concat(made) };
  emit();
  if (state.storage === 'idb') await writeMany(made);
  schedulePush();
  return made.length;
}

/**
 * 改一笔账。金额、日期、项目、类别、支付方式、备注都能改 ——
 * 记错一个数字就整条重记的话，回收站里会堆满「差一块钱」的重复条目。
 */
export async function updateFee(
  id: string,
  input: Partial<FeeInput> & { note?: string }
): Promise<boolean> {
  const found = state.events.filter(function (e) {
    return e.id === id && e.type === 'check_fee';
  })[0];
  if (!found) return false;
  if (blockWrite('修改花费')) return false;
  const p = (found.payload || {}) as Record<string, unknown>;
  const nextPayload: Record<string, unknown> = { ...p };
  if (input.nodeId !== undefined) nextPayload.nodeId = input.nodeId;
  if (input.item !== undefined) nextPayload.item = input.item;
  if (input.amountFen !== undefined) nextPayload.amountFen = input.amountFen;
  if (input.category !== undefined) nextPayload.category = input.category;
  if (input.pay !== undefined) nextPayload.pay = input.pay;
  if (input.insFen !== undefined) {
    /* 统筹额永远不能超过总额：改金额时把金额改小了、统筹额没跟着改，
       会算出负的自付（界面上就是「自己付 -¥120」）。这里夹一刀比在界面上解释便宜。 */
    const amt = input.amountFen !== undefined ? input.amountFen : Number(p.amountFen);
    const ins = Number(input.insFen);
    nextPayload.insFen = isFinite(ins) && ins > 0 ? Math.min(Math.round(ins), Math.round(amt) || 0) : 0;
  }
  return updateEvent(id, {
    payload: nextPayload,
    at: input.at || found.at,
    note: input.note !== undefined ? input.note : found.note,
  });
}

/** 删一笔账：软删（进回收站，能恢复、能同步给另一台设备） */
export async function deleteFee(id: string): Promise<void> {
  await deleteEvent(id);
}

/* ---------- 故事：讲过了 / 收藏 ---------- */

/**
 * 每篇的讲述统计（讲了几次、每天各几次、最近哪天）。口径在 lib/story/marks.ts。
 * 2026-12 故事升级：讲述记录按当前宝宝归属过滤（复用 belongsToActiveBaby），
 * 缺 babyId 的旧事件按现有规则归第一个宝宝；收藏仍是家庭共享，不过滤。
 */
export function storyTold(): Record<string, Told> {
  return toldOf(
    state.events.filter(function (e) {
      return e.type === STORY_TOLD && belongsToActiveBaby(e);
    })
  );
}

/** 收藏的故事 id，按收藏先后排（家庭共享范围不变） */
export function storyFavs(): string[] {
  return favIds(state.events);
}

export type MarkToldResult = {
  ok: boolean;
  why?: 'blocked' | 'preview' | 'busy' | 'failed';
};

/* 同一身份 + 宝宝 + 篇目正在提交时挡下第二次点击：防双击写出两笔 */
const inflightTold: Record<string, true> = {};

/**
 * 记一次「讲过了」。
 * 每讲一遍写一条，不合并：家长想知道「这篇他听了几遍了」，
 * 而「讲过且只在今天有效」的合并写法会把这件事抹掉。
 *
 * 2026-12 故事升级：
 *  - 返回真实落库结果（原来返回 void，被挡时 addEvent 返回 id:'' 也被当成成功）；
 *  - 预览日期下不写，避免用预览日期伪造记录或污染真实今天；
 *  - 权限挡下（游客 / 只读成员）走 blockWrite 弹已有说明并返回 blocked；
 *  - 本地落库失败（addEvent 抛错）返回 failed，界面留在原文允许重试或跳过；
 *  - 成功仍走原有离线同步（addEvent 里的 schedulePush）。
 */
export async function markStoryTold(id: string): Promise<MarkToldResult> {
  if (state.previewDate) return { ok: false, why: 'preview' };
  if (!canWrite()) {
    blockWrite('记录故事');
    return { ok: false, why: 'blocked' };
  }
  const scopeKey = [
    state.phase,
    state.user ? state.user.username : '',
    state.profile.activeBabyId || (state.profile.babies && state.profile.babies[0] ? state.profile.babies[0].id : ''),
  ].join('|');
  const flight = scopeKey + '|' + id;
  if (inflightTold[flight]) return { ok: false, why: 'busy' };
  inflightTold[flight] = true;
  try {
    /* 真实本地落库：addEvent 在写失败时会撤回乐观记录并抛错；被挡时返回 id:'' */
    const ev = await addEvent(STORY_TOLD, { id: id }, state.realToday);
    if (!ev || !ev.id) return { ok: false, why: 'blocked' };
    return { ok: true };
  } catch (e) {
    return { ok: false, why: 'failed' };
  } finally {
    delete inflightTold[flight];
  }
}

/** 收藏开关。取消不是删行而是软删，否则另一半手机下次拉全量又把收藏带回来。 */
export async function toggleStoryFav(id: string): Promise<void> {
  if (blockWrite('收藏故事')) return;
  const found = state.events.filter(function (e) {
    return e.type === STORY_FAV && !e.deletedAt && e.payload && e.payload.id === id;
  })[0];
  if (found) {
    const now = new Date().toISOString();
    const tomb: Ev = { ...found, deletedAt: now, updatedAt: now };
    state = {
      ...state,
      events: state.events.filter(function (e) {
        return e.id !== found.id;
      }),
      // 收藏的墓碑也进回收站队列：不是为了让人「恢复收藏」，
      // 而是推送时要带上，否则取消收藏在另一台设备上会复活。
      trash: addTombstone(state.trash, tomb),
    };
    emit();
    if (state.storage === 'idb') {
      await write('events', tomb);
    }
    schedulePush();
    return;
  }
  await addEvent(STORY_FAV, { id: id }, state.realToday);
}

/**
 * 这些类型的记录是「关于某个宝宝」的。
 * 单宝宝时不需要区分；一旦档案里有两个孩子，就必须按 activeBabyId 过滤，
 * 否则双胎的喂养、睡眠会加在一起，两边都算错。
 */
const BABY_SCOPED = [
  'nb_feed',
  'nb_pump',
  'nb_sleep',
  'nb_diaper',
  'nb_weight',
  'nb_temp',
  'nb_jaundice',
  'nb_vitd',
  'nb_vax',
  'nb_check',
  'nb_task',
  'nb_care',
  'nb_cord_off',
  'growth_measure',
  'growth_mile',
  'vac_done',
  /* 2026-12：讲述记录按宝宝归属（缺 babyId 的旧事件归第一个宝宝），收藏仍家庭共享 */
  'story_told',
];

/**
 * 这条记录是否属于当前宝宝。
 * 没有 babyId 的旧记录归第一个宝宝——迁移不了历史数据时，这是唯一不丢记录的分法。
 */
export function belongsToActiveBaby(e: Ev): boolean {
  const babies = state.profile.babies;
  if (!babies || babies.length <= 1) return true;
  const target = state.profile.activeBabyId || babies[0].id;
  const owner = e.babyId || babies[0].id;
  return owner === target;
}

export function eventsOf(type: string): Ev[] {
  const scoped = BABY_SCOPED.indexOf(type) >= 0;
  return state.events
    .filter(function (e) {
      if (e.type !== type || e.deletedAt) return false;
      return scoped ? belongsToActiveBaby(e) : true;
    })
    .sort(function (a, b) {
      return a.at < b.at ? -1 : a.at > b.at ? 1 : 0;
    });
}

/** 切换当前记录对象（双胎/二胎用）。单宝宝时什么也不做。 */
export async function setActiveBaby(id: string): Promise<void> {
  if (blockWrite('切换宝宝')) return;
  const list = state.profile.babies;
  if (!list || !list.length) return;
  // 已经是他了就别写一次库、推一次服务端：切换是高频动作，空写会白触发同步
  if ((state.profile.activeBabyId || list[0].id) === id) return;
  const target = list.filter(function (b) {
    return b.id === id;
  })[0];
  if (!target) return;
  const next: Profile = {
    ...state.profile,
    activeBabyId: id,
    /* nbBirth 只是「当前宝宝出生信息」的镜像，真正分宝宝的那份在 babies[i].birth。
       目标宝宝还没录过出生信息时保留原值，不要清空——清空会让只能读 nbBirth 的
       老路径（导出、旧客户端）丢掉出生日期。 */
    nbBirth: target.birth || state.profile.nbBirth,
    updatedAt: new Date().toISOString(),
  };
  state = { ...state, profile: next };
  emit();
  if (state.storage === 'idb') await write('profile', { key: 'main', value: next });
  schedulePush();
}

/* ---------------- 多宝：读 ---------------- */

/** 当前在记录的那个孩子；单宝宝（babies 为空）返回 null。 */
export function activeBabyOf(p: Profile): BabyInfo | null {
  const list = p.babies;
  if (!list || !list.length) return null;
  const id = p.activeBabyId || list[0].id;
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  // activeBabyId 指向一个已经被删掉的宝宝：退回第一个，别让页面全空着
  return list[0];
}

/**
 * 当前宝宝的出生信息。**页面统一从这里取，不要直接读 profile.nbBirth。**
 *
 * 单宝宝走老字段；多宝从 activeBaby.birth 取。直接读 nbBirth 的后果很具体：
 * 切到妹妹之后，日龄还是按哥哥的出生日期算，体重下降还是拿哥哥的出生体重作分母。
 */
export function birthOf(p: Profile): NbBirthInfo | undefined {
  const b = activeBabyOf(p);
  if (!b) return p.nbBirth;
  return b.birth;
}

/* ---------------- 多宝：写 ---------------- */

function newBabyId(): string {
  return 'b' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
}

function toBirth(input: { bornAt: string; birthWeightG?: number; deliveryMode?: 'vaginal' | 'csection' }): NbBirthInfo {
  return {
    bornAt: input.bornAt,
    /* 体重留空记 0。weightTrend 遇到 0 会返回 null，界面显示「—」，
       而不是拿一个假体重去算下降百分比——「较出生 −100%」比空着更吓人。 */
    birthWeightG: Math.max(0, Math.round(Number(input.birthWeightG) || 0)),
    deliveryMode: input.deliveryMode === 'csection' ? 'csection' : 'vaginal',
  };
}

export interface BabyInput {
  name: string;
  bornAt: string;
  birthWeightG?: number;
  deliveryMode?: 'vaginal' | 'csection';
}

/**
 * 加一个宝宝（双胎的另一个、或者老二）。
 *
 * 第一次加的时候要把现有档案「收养」成第一个孩子：老数据里 profile.nbBirth 是
 * 唯一那份出生信息，不知道它属于谁，但只可能属于「已经在记的那个孩子」。
 *
 * **不动任何历史事件。** 老记录的 babyId 是空的，而空 babyId 一律算第一个宝宝
 * （见 belongsToActiveBaby），所以老大以前的喂养、睡眠切过去还在，不需要迁移数据。
 * 迁移历史记录是不可逆操作，能不碰就不碰。
 *
 * 加完把当前记录对象切到新宝宝：用户点「加一个宝宝」，多半就是刚生下来要开始记他。
 */
export async function addBaby(input: BabyInput): Promise<BabyInfo> {
  const list = (state.profile.babies || []).slice();
  if (!list.length && state.profile.nbBirth) {
    const nb = state.profile.nbBirth;
    list.push({ id: newBabyId(), name: '大宝', bornAt: nb.bornAt, birth: nb });
  }
  const birth = toBirth(input);
  const baby: BabyInfo = {
    id: newBabyId(),
    name: input.name.trim() || '宝宝 ' + (list.length + 1),
    bornAt: birth.bornAt,
    birth: birth,
  };
  list.push(baby);
  await updateProfile({ babies: list, activeBabyId: baby.id, nbBirth: birth });
  return baby;
}

/** 改名字 / 改出生信息。名字留空时保留原名，不把称呼改没。 */
export async function updateBaby(id: string, patch: BabyInput): Promise<void> {
  const list = (state.profile.babies || []).map(function (b) {
    if (b.id !== id) return b;
    /* 老数据可能只有 bornAt 没有 birth：先把残缺的那份补成完整结构，
       否则改体重会把出生时间改丢。 */
    const birth = toBirth({
      bornAt: patch.bornAt || b.bornAt || (b.birth ? b.birth.bornAt : ''),
      birthWeightG: patch.birthWeightG !== undefined ? patch.birthWeightG : b.birth ? b.birth.birthWeightG : 0,
      deliveryMode: patch.deliveryMode || (b.birth ? b.birth.deliveryMode : 'vaginal'),
    });
    return { ...b, name: patch.name.trim() || b.name, bornAt: birth.bornAt, birth: birth };
  });
  const active = activeBabyOf({ ...state.profile, babies: list });
  await updateProfile({ babies: list, nbBirth: active && active.birth ? active.birth : state.profile.nbBirth });
}

/**
 * 删掉一个宝宝（加错了、或者本来就不该有）。
 *
 * 删到只剩一个（或一个不剩）时，belongsToActiveBaby 会走「<=1 一律算自己的」那条短路，
 * 所以两个宝宝名下的记录会重新合并可见，不会因为删档而集体消失。
 * 真正会看不见的只有「还剩两个及以上、但删掉的是当前记录对象」这一种情况，界面会提示。
 */
export async function removeBaby(id: string): Promise<void> {
  const list = (state.profile.babies || []).filter(function (b) {
    return b.id !== id;
  });
  if (!list.length) {
    // 一个都不剩：回到单宝宝路径，出生信息留在 nbBirth 上，日龄不会凭空消失
    await updateProfile({ babies: undefined, activeBabyId: undefined });
    return;
  }
  const stillActive = list.filter(function (b) {
    return b.id === state.profile.activeBabyId;
  })[0];
  const cur = stillActive || list[0];
  await updateProfile({
    babies: list,
    activeBabyId: cur.id,
    nbBirth: cur.birth || state.profile.nbBirth,
  });
}

/** 写当前宝宝的出生信息。单宝宝写 profile.nbBirth，多宝写进 babies[i].birth。 */
export async function setNbBirth(info: NbBirthInfo): Promise<void> {
  const b = activeBabyOf(state.profile);
  if (!b) {
    await updateProfile({ nbBirth: info });
    return;
  }
  const list = (state.profile.babies || []).map(function (x) {
    return x.id === b.id ? { ...x, bornAt: info.bornAt, birth: info } : x;
  });
  await updateProfile({ babies: list, nbBirth: info });
}

/** 人眼可读的 JSON，UTF-8 中文不转义 */
export function exportBackup(): string {
  return JSON.stringify(
    {
      format: 'nurture-desk-backup',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      disclaimer: '本工具仅作记录与科普参考，不构成医疗建议；任何异常请以来院面诊为准。',
      deviceId: state.profile.deviceName,
      profile: state.profile,
      events: state.events,
    },
    null,
    2
  );
}

export interface ImportResult {
  added: number;
  updated: number;
  skipped: number;
}

export async function importBackup(text: string): Promise<ImportResult> {
  /* 导入同样是写操作：游客导进来的东西永远不会同步出去，等于白导。 */
  if (blockWrite('导入备份')) return { added: 0, updated: 0, skipped: 0 };
  const data = JSON.parse(text);
  if (!data || data.format !== 'nurture-desk-backup' || !Array.isArray(data.events)) {
    throw new Error('不是可识别的备份文件（缺少 format 或 events）。');
  }
  const incoming: Ev[] = data.events;
  const existing = state.events;
  const byId: Record<string, Ev> = {};
  for (let i = 0; i < existing.length; i++) byId[existing[i].id] = existing[i];
  let added = 0;
  let updated = 0;
  let skipped = 0;
  const merged = existing.slice();
  for (let i = 0; i < incoming.length; i++) {
    const e = incoming[i];
    const old = byId[e.id];
    if (!old) {
      merged.push(e);
      added += 1;
    } else if ((e.updatedAt || '') > (old.updatedAt || '')) {
      const at = merged.indexOf(old);
      merged[at] = e;
      updated += 1;
    } else {
      skipped += 1;
    }
  }
  /* 备份文件里可能带墓碑（别的设备导出的），照样拆开：
     直接塞进 events 的话，删掉的记录会在导入后「复活」。 */
  const split = splitTrash(merged);
  let trash = state.trash;
  for (let i = 0; i < split.trash.length; i++) trash = addTombstone(trash, split.trash[i]);
  state = { ...state, events: split.events, trash: trash };
  emit();
  if (state.storage === 'idb') await writeMany(merged);
  schedulePush();
  return { added: added, updated: updated, skipped: skipped };
}

/**
 * 清空全部记录。档案（预产期）保留：那是两个人共用的一份口径，
 * 手滑清掉会让另一半那边的孕周直接失去依据。
 */
export async function wipeAll(): Promise<void> {
  if (blockWrite('清空数据')) return;
  const keep = state.profile;
  await clearAll();
  // 回收站一起清：库里都清空了，内存里还留着一堆墓碑就成了幽灵数据
  state = { ...state, events: [], trash: [], profile: keep, ready: true, syncing: false };
  try {
    await write('profile', { key: 'main', value: keep });
  } catch {
    // 本地写失败不影响内存状态
  }
  emit();
  if (getToken()) {
    await pushState(keep, [], true); // 全量替换服务端事件，档案照旧
  }
  state = {
    ...state,
    storage: remoteAvailable() && getToken() ? 'synced' : state.storage,
    lastSync: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
  };
  emit();
}
