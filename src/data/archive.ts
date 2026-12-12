/**
 * 归档：把「当前全部记录」打包成一个能长期躺在云盘里的文件。
 *
 * 为什么单独一层，而不是继续用「我的」页里那个下载按钮：
 *
 * 1. **备份的价值全在「会不会真的做」**。下载按钮点完，文件躺在手机的
 *    Download 目录里，换机、清缓存、格式化一次就没了。真正能活下来的是
 *    云盘里那份。所以这里的动作是「存到云盘」，下载只是它不支持的退路。
 *
 * 2. **联通云盘没有开放 API**（截至现在），能走通的只有系统分享面板：
 *    手机浏览器里 navigator.share 带一个 File 出去，面板里就有联通云盘、
 *    微信、邮件。这条路不依赖任何服务商接口，换哪家云盘都能用。
 *    将来它真开放了 WebDAV / S3，加在 saveArchive() 里就够，调用方不用改。
 *
 * 3. **文件名要能自己说明自己**。半年后云盘里有十几个备份，靠打开看内容
 *    分辨哪个是最后一份，等于没有备份。所以名字里带日期和条数。
 *
 * 数据格式与 exportBackup() 完全一致（nurture-desk-backup v1），只是多了
 * 一个 archive 字段做说明。importBackup() 认的是 format + events，所以
 * 归档文件可以直接导入，不需要另写一条恢复路径。
 */
import { exportBackup } from './store';
import { apiUrl, timeoutSignal } from './api';
import { authHeader } from './auth';

const ARCHIVE_KEY = 'nd_archive_at';
const ARCHIVE_COUNT_KEY = 'nd_archive_count';

/** 多久算「该备份了」。一个月一次太稀，换机往往就在某个普通的日子 */
const DUE_DAYS = 7;

export type ArchiveSummary = {
  /** 活着的记录条数 */
  events: number;
  babies: number;
  /** 记录覆盖的时间范围，YYYY-MM-DD；没有记录时为空串 */
  firstAt: string;
  lastAt: string;
  bytes: number;
};

export type ArchiveFile = {
  name: string;
  blob: Blob;
  summary: ArchiveSummary;
};

/**
 * 文件名：育儿记录-2026-12-10-128条.json
 *
 * 用中文而不是 nurture-backup-20261210：这个文件最终要躺在云盘里被
 * 家里其他人看见，能一眼认出是什么，比机器友好更重要。
 */
function fileName(today: string, count: number): string {
  return '育儿记录-' + today + '-' + count + '条.json';
}

function summarize(events: unknown[], babies: number, bytes: number): ArchiveSummary {
  let first = '';
  let last = '';
  for (let i = 0; i < events.length; i++) {
    const at = String((events[i] as { at?: string }).at || '');
    if (!/^\d{4}-\d{2}-\d{2}/.test(at)) continue;
    const d = at.slice(0, 10);
    if (!first || d < first) first = d;
    if (!last || d > last) last = d;
  }
  return { events: events.length, babies: babies, firstAt: first, lastAt: last, bytes: bytes };
}

/** 现在打一份归档。today 传真实的今天（预览日期不参与命名）。 */
export function buildArchive(today: string): ArchiveFile {
  const raw = JSON.parse(exportBackup()) as Record<string, unknown>;
  const events = Array.isArray(raw.events) ? raw.events : [];
  const profile = (raw.profile || {}) as { babies?: unknown[] };
  const babies = Array.isArray(profile.babies) ? profile.babies.length : 0;

  const summary = summarize(events, babies, 0);
  const body = {
    ...raw,
    archive: {
      savedAt: new Date().toISOString(),
      /* 这一句是写给半年后打开这个文件的自己看的：
         它到底是什么、能不能直接导回去。 */
      note: '本文件可直接用「导入备份」还原。JSON 人眼可读，不做加密——里面有孩子的喂养与健康记录，请只放在自己信得过的云盘里。',
      counts: { events: summary.events, babies: summary.babies },
      range: summary.firstAt ? summary.firstAt + ' ~ ' + summary.lastAt : '',
    },
  };
  const text = JSON.stringify(body, null, 2);
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  return {
    name: fileName(today, summary.events),
    blob: blob,
    summary: summarize(events, babies, blob.size),
  };
}

function download(a: ArchiveFile): void {
  const url = URL.createObjectURL(a.blob);
  const el = document.createElement('a');
  el.href = url;
  el.download = a.name;
  document.body.appendChild(el);
  el.click();
  document.body.removeChild(el);
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 1000);
}

type ShareCapable = {
  canShare?: (data: { files?: File[] }) => boolean;
  share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>;
};

/**
 * 存到云盘。返回走了哪条路，界面据此说不同的话。
 *
 * 手机上走系统分享面板（联通云盘、微信、邮件都在里面），
 * 桌面浏览器和不支持分享的 WebView 退回下载。
 */
export async function saveArchive(a: ArchiveFile): Promise<'share' | 'download'> {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Navigator & ShareCapable;
  if (nav.share && nav.canShare) {
    let file: File | null = null;
    try {
      file = new File([a.blob], a.name, { type: 'application/json' });
    } catch {
      file = null; // 老 WebView 没有 File 构造器
    }
    if (file && nav.canShare({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: '育儿记录备份', text: a.name });
        return 'share';
      } catch (e) {
        /* 用户在面板上点了取消：这不是失败，别弹「保存失败」吓人。
           AbortError 是标准，个别浏览器抛的是别的名字，所以两种都放过。 */
        const name = e instanceof Error ? e.name : '';
        if (name === 'AbortError' || name === 'NotAllowedError') return 'share';
        // 真出错了才退回下载
      }
    }
  }
  download(a);
  return 'download';
}

/** 记下这次备份，供「上次备份」提示用。 */
export function markArchived(count: number): void {
  try {
    window.localStorage.setItem(ARCHIVE_KEY, String(Date.now()));
    window.localStorage.setItem(ARCHIVE_COUNT_KEY, String(count));
  } catch {
    // 隐私模式：本次会话内不提示，不影响功能
  }
}

/** 上次备份时间（毫秒时间戳），0 表示从没备份过。 */
export function lastArchiveAt(): number {
  try {
    return Number(window.localStorage.getItem(ARCHIVE_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function lastArchiveCount(): number {
  try {
    return Number(window.localStorage.getItem(ARCHIVE_COUNT_KEY)) || 0;
  } catch {
    return 0;
  }
}

/**
 * 该不该提醒备份。
 *
 * 只要「有记录」且「超过 7 天没存过」就提醒——包括从没存过。
 * 没有记录时不提醒：刚建档就催人备份，只会让人把这个提示当噪音。
 */
export function archiveDue(eventCount: number, now: number): boolean {
  if (eventCount <= 0) return false;
  const last = lastArchiveAt();
  if (!last) return true;
  return now - last > DUE_DAYS * 86400 * 1000;
}

/** 「上次备份」的人话。 */
export function lastArchiveLine(now: number): string {
  const last = lastArchiveAt();
  if (!last) return '还没有存过云端备份';
  const days = Math.floor((now - last) / 86400000);
  const n = lastArchiveCount();
  const size = n ? ' · ' + n + ' 条' : '';
  if (days <= 0) return '今天存过' + size;
  if (days === 1) return '昨天存过' + size;
  return days + ' 天前存过' + size;
}

/* ------------------------------------------------------------------ 下行

上面那一整套是「往上送」：打包、分享、落进云盘。这一节是反方向 ——
云盘里的备份怎么回到库里。

联通云盘没有开放 API，所以「取回来」的最后一公里仍然是人在 App 里点
「下载」。但点完之后不再需要人做别的事：文件落到 /sdcard/Download/ 或
育儿归档/导入/，手机上的外送脚本两分钟内投进服务端的 inbox/，服务端的
restore 线程解析、合并、入库。这里只负责「看一眼进度」和「立刻合」。

为什么界面要显示「等着几份」：点了下载、云盘那头在转圈，用户看不见
本地到底收没收到。有个数字，就知道该等还是该重下。
*/

export type CloudDown = {
  dir: string;
  waiting: string[];
  done: string[];
  at: number;
  ok: boolean;
  file: string;
  target: string;
  added: number;
  updated: number;
  skipped: number;
  error: string;
};

export type CloudUp = {
  latest: string;
  ageHours: number;
  onDisk: number;
  hours: number;
  dir: string;
};

/** 真正跟云盘说话的那一层（服务端 wocloud 桥）的状态 */
export type CloudLink = {
  loggedIn: boolean;
  name: string;
  dir: string;
  hasNode: boolean;
  uploaded: number;
  upFile: string;
  upAt: number;
  downFile: string;
  downAt: number;
  at: number;
  ok: boolean;
  error: string;
  needLogin: boolean;
};

export type CloudStatus = { up: CloudUp; down: CloudDown; cloud: CloudLink };

/**
 * 通道两头的状态。返回 null 表示「问不到」——
 * 没登录、不是服务器主人、或者这次网络不通。调用方据此决定要不要出现。
 */
export async function cloudStatus(): Promise<CloudStatus | null> {
  const t = timeoutSignal(8000);
  try {
    const r = await fetch(apiUrl('/api/cloud/status'), {
      headers: authHeader(),
      signal: t.signal,
    });
    const ctype = r.headers.get('Content-Type') || '';
    if (ctype.indexOf('json') < 0) return null;
    const d = (await r.json()) as { ok?: boolean; up?: CloudUp; down?: CloudDown; cloud?: CloudLink };
    if (!d || !d.ok || !d.down) return null;
    return { up: d.up as CloudUp, down: d.down as CloudDown, cloud: (d.cloud || null) as CloudLink };
  } catch {
    return null;
  } finally {
    t.done();
  }
}

export type ImportReply = {
  ok: boolean;
  added: number;
  updated: number;
  skipped: number;
  target: string;
  error: string;
  waiting: string[];
};

/**
 * 让服务端把 inbox 里的备份合进来。
 * 不传文件名就「有就全合」——用户点的是「恢复」，不是「挑一份恢复」。
 */
export async function runCloudImport(file?: string): Promise<ImportReply | null> {
  const t = timeoutSignal(30000); // 打包含解压，手机上要给它留点时间
  try {
    const r = await fetch(apiUrl('/api/cloud/import'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify(file ? { file: file } : {}),
      signal: t.signal,
    });
    const ctype = r.headers.get('Content-Type') || '';
    if (ctype.indexOf('json') < 0) return null;
    const d = (await r.json()) as {
      ok?: boolean;
      import?: { added?: number; updated?: number; skipped?: number; target?: string; error?: string };
      waiting?: string[];
      error?: string;
    };
    const imp = d.import || {};
    return {
      ok: Boolean(d.ok),
      added: Number(imp.added) || 0,
      updated: Number(imp.updated) || 0,
      skipped: Number(imp.skipped) || 0,
      target: String(imp.target || ''),
      error: String(d.error || imp.error || ''),
      waiting: Array.isArray(d.waiting) ? d.waiting : [],
    };
  } catch {
    return null;
  } finally {
    t.done();
  }
}

/** 「从云盘恢复」这一行的小字。 */
export function cloudDownLine(st: CloudStatus | null, now: number): string {
  if (!st) return '还没有从云盘取回过备份';
  const d = st.down;
  if (d.waiting && d.waiting.length) {
    return d.waiting.length + ' 份备份在等 · 点一下合进来';
  }
  if (d.ok && d.at) {
    const days = Math.floor((now - d.at * 1000) / 86400000);
    const when = days <= 0 ? '今天' : days === 1 ? '昨天' : days + ' 天前';
    const got = d.added + d.updated;
    return when + '合过一份：新增 ' + d.added + ' 条、更新 ' + d.updated + ' 条（跳过 ' + d.skipped + ' 条）' +
      (got ? '' : '，和本地一致');
  }
  return '还没有从云盘取回过备份';
}

/** 多久以前的人话，给状态面板用。 */
function agoText(at: number, now: number): string {
  if (!at) return '还没跑过';
  const ms = now - at * 1000;
  if (ms < 60000) return '刚刚';
  const min = Math.floor(ms / 60000);
  if (min < 60) return min + ' 分钟前';
  const h = Math.floor(min / 60);
  if (h < 24) return h + ' 小时前';
  return Math.floor(h / 24) + ' 天前';
}

/**
 * 通道状态面板的几行字。分开写是因为它们的「坏法」不一样：
 * 本机归档没跑 → 数据只剩库里一份；云盘没登录 → 传不上去，但也不会丢；
 * 待导入 N 份 → 数据已经到手，只是还没合。
 * 混成一句话，出事时分不清该先修哪儿。
 */
export function cloudPanelLines(
  st: CloudStatus | null,
  now: number
): { k: string; v: string; warn: boolean }[] {
  if (!st) return [];
  const up = st.up;
  const c = st.cloud;
  const out: { k: string; v: string; warn: boolean }[] = [];

  let upLine = '还没打过一份';
  if (up && up.onDisk) {
    const last = up.ageHours >= 0 ? agoText(now / 1000 - up.ageHours * 3600, now) : '';
    upLine = up.onDisk + ' 份，最近一份 ' + last + (up.hours ? '（每 ' + up.hours + ' 小时一份）' : '');
  }
  out.push({ k: '本机归档', v: upLine, warn: !(up && up.onDisk) });

  if (!c || !c.hasNode) {
    out.push({ k: '云盘', v: c && !c.hasNode ? '桥没装好（缺 node / wocloud）' : '这台设备没接云盘桥', warn: true });
  } else if (!c.loggedIn) {
    out.push({ k: '云盘', v: '还没登录：扫一次码就能自动传', warn: true });
  } else {
    const parts = ['已登录'];
    if (c.name) parts.push('目录「' + c.name + '」');
    parts.push('上次上传 ' + (c.upFile ? agoText(c.upAt, now) : '还没传过'));
    if (c.error) parts.push('上次出错：' + c.error);
    out.push({ k: '云盘', v: parts.join(' · '), warn: Boolean(c.error) });
  }

  const w = st.down.waiting;
  out.push({
    k: '待导入',
    v: w.length ? w.length + ' 份等着合进来' : '没有',
    warn: w.length > 0,
  });
  return out;
}

/** 立刻跟云盘对一次（传上去 + 取下来）。服务端只放给服务器主人。 */
export async function runCloudSync(): Promise<{ ok: boolean; error: string; needLogin: boolean } | null> {
  const t = timeoutSignal(120000); // 上传要几十秒；失败时还得等超时
  try {
    const r = await fetch(apiUrl('/api/cloud/sync'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: '{}',
      signal: t.signal,
    });
    const ctype = r.headers.get('Content-Type') || '';
    if (ctype.indexOf('json') < 0) return null;
    const d = (await r.json()) as { ok?: boolean; error?: string; needLogin?: boolean };
    return { ok: Boolean(d.ok), error: String(d.error || ''), needLogin: Boolean(d.needLogin) };
  } catch {
    return null;
  } finally {
    t.done();
  }
}
