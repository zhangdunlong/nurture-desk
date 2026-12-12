/**
 * 产检报告照片：本机留缩略图，原图在服务器（以及云盘）。
 *
 * 为什么要有这个：B 超单、血常规、糖耐结果拍完就沉在手机相册里，
 * 三个月后要「上次那张单子」只能从几千张照片里翻。挂到对应产检节点上，
 * 打开节点就是那一次的检查项目 + 当时的单子 + 当时的数值，一条线走得通。
 *
 * 三条设计取舍：
 *  1. **原图上传，本机只留缩略图**。以前的注释写的是「只存本机，不上传」，
 *     那版有三条躲不掉的后果：清一次浏览器数据就没了（用户不会觉得自己
 *     删了数据）、换台手机登录看到空相册、每台设备各存一份没法清理。
 *     现在原图落在服务端 files/<家>/<id>.jpg，本机 IndexedDB 里只留 360 边的
 *     缩略图——列表照样立刻能画出来，要点开看清楚字时再按需取原图。
 *  2. **存之前先压到 1600 长边**。手机直出四五 MB，十二张就五十多 MB，
 *     传上去要等到天荒地老；1600 边上放大看化验单的字够清楚。
 *  3. **上传不阻塞界面**。照片先落本机、立刻返回，上传在后台排队。
 *     关掉页面也没关系：传不上去的那张 `remote` 还是 false，下次同步补传。
 *
 * 服务端不认「客户端说完就完了」：`remote: true` 只在服务端真的回了 ok 之后才写，
 * 这样「上传失败但界面显示已同步」这种谎话在数据结构层面就写不出来。
 */
import { countByIndex, del, readAll, readIndex, write, type FileRec } from './db';
import { nowISO } from '../lib/date';
import { apiUrl, demoteLane, laneOf, timeoutSignal } from './api';
import { authHeader, getToken } from './auth';
import { blockWrite } from './store';
import { remoteAvailable } from './sync';

/** 一个节点最多挂几张。够放一次产检的全套单子，也不至于让某次检查吃掉整个配额 */
export const PHOTOS_PER_NODE = 12;

const FULL_EDGE = 1600;
const FULL_Q = 0.8;
const THUMB_EDGE = 360;
const THUMB_Q = 0.7;

/** 待删除的照片 id：离线删掉的那些，等下次同步再补一刀 */
const DEL_KEY = 'nd_photo_del';
/** 两次自动同步之间至少隔这么久，免得来回切页面就刷一遍清单 */
const SYNC_GAP = 30000;

type Src = { img: CanvasImageSource; w: number; h: number };

function newId(): string {
  return 'ph' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function loadEl(file: Blob): Promise<HTMLImageElement> {
  return new Promise(function (resolve, reject) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error('打不开'));
    };
    img.src = url;
  });
}

/**
 * 解成可画的图。
 * 优先 createImageBitmap 并声明 from-image：手机拍的化验单常带 EXIF 旋转标记，
 * 不解的话存下来是躺着的——医生看着要歪头。
 * 老内核不认这个参数会抛错，退回 <img>，至少不失败。
 */
async function decode(file: Blob): Promise<Src> {
  const w = window as unknown as {
    createImageBitmap?: (b: Blob, o?: { imageOrientation?: string }) => Promise<ImageBitmap>;
  };
  if (typeof w.createImageBitmap === 'function') {
    try {
      const bmp = await w.createImageBitmap(file, { imageOrientation: 'from-image' });
      return { img: bmp, w: bmp.width, h: bmp.height };
    } catch (e) {
      /* 参数不支持，或这张图内核解不了 → 走下面 */
    }
  }
  const el = await loadEl(file);
  if (!el.naturalWidth) throw new Error('打不开');
  return { img: el, w: el.naturalWidth, h: el.naturalHeight };
}

function render(src: Src, maxEdge: number, q: number): Promise<{ blob: Blob; w: number; h: number }> {
  const scale = Math.min(1, maxEdge / Math.max(src.w, src.h));
  const w = Math.max(1, Math.round(src.w * scale));
  const h = Math.max(1, Math.round(src.h * scale));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) return Promise.reject(new Error('画布不可用'));
  /* 先铺白底：带透明通道的截图转 JPEG 会变黑底，白底单据看着像被涂黑了 */
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(src.img, 0, 0, w, h);
  return new Promise(function (resolve, reject) {
    cv.toBlob(
      function (b) {
        if (!b) {
          reject(new Error('压缩失败'));
          return;
        }
        resolve({ blob: b, w: w, h: h });
      },
      'image/jpeg',
      q
    );
  });
}

/* ---------------------------------------------------------------- 与服务端 */

/** Blob → base64。不能一次 spread 进去：25 万字节的参数能把调用栈撑爆。 */
async function toB64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  const STEP = 8192;
  for (let i = 0; i < buf.length; i += STEP) {
    s += String.fromCharCode.apply(null, Array.prototype.slice.call(buf, i, i + STEP) as number[]);
  }
  return btoa(s);
}

function delQueue(): string[] {
  try {
    const raw = window.localStorage.getItem(DEL_KEY);
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function setDelQueue(ids: string[]): void {
  try {
    window.localStorage.setItem(DEL_KEY, JSON.stringify(ids.slice(0, 300)));
  } catch {
    /* 隐私模式下存不了：最坏情况是删掉的照片在别的设备上还看得见，
       不会反过来把删掉的东西变回来 */
  }
}

function queueDelete(id: string): void {
  const q = delQueue();
  if (q.indexOf(id) < 0) q.push(id);
  setDelQueue(q);
}

async function postJson(path: string, body: unknown, timeout = 30000): Promise<Record<string, unknown> | null> {
  const url = apiUrl(path);
  const t = timeoutSignal(timeout);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeader()),
      body: JSON.stringify(body),
      signal: t.signal,
    });
    t.done();
    if (!resp.ok) return null;
    return (await resp.json()) as Record<string, unknown>;
  } catch {
    t.done();
    demoteLane(laneOf(url));
    return null;
  }
}

/** 传一张上去。成功返回 true，并且把本机那份原图删掉。 */
async function pushOne(rec: FileRec): Promise<boolean> {
  if (!rec.blob || !rec.thumb) return false;
  let full: string;
  let thumb: string;
  try {
    full = await toB64(rec.blob);
    thumb = await toB64(rec.thumb);
  } catch {
    return false;
  }
  const d = await postJson(
    '/api/files/put',
    {
      meta: { id: rec.id, nodeId: rec.nodeId, at: rec.at, name: rec.name, w: rec.w, h: rec.h, size: rec.size },
      full: full,
      thumb: thumb,
    },
    /* 一张 300KB 在隧道上要十几秒，给 90 秒：这不是首屏，但也不能无限挂着 */
    90000
  );
  if (!d || !d.ok) return false;
  /* 关键一步：服务端确认之后才丢掉本机原图。
     反过来的顺序（先删后传）一旦传失败，照片就只剩缩略图了——
     用户丢的是一整套检查单，而且没有任何提示。 */
  const next: FileRec = {
    id: rec.id,
    nodeId: rec.nodeId,
    at: rec.at,
    name: rec.name,
    mime: rec.mime,
    size: rec.size,
    w: rec.w,
    h: rec.h,
    thumb: rec.thumb,
    remote: true,
  };
  try {
    await write('files', next);
  } catch {
    /* 写不进去也不影响：原图已经安全到服务端了，本机多留一份而已 */
  }
  return true;
}

/** 取回服务端的照片清单；失败返回 null（调用方不该把它当成「服务端是空的」） */
async function fetchList(): Promise<FileRec[] | null> {
  const url = apiUrl('/api/files/list');
  const t = timeoutSignal(15000);
  try {
    const resp = await fetch(url, { cache: 'no-store', headers: authHeader(), signal: t.signal });
    t.done();
    if (!resp.ok) return null;
    const d = await resp.json();
    if (!d || !Array.isArray(d.files)) return null;
    return d.files as FileRec[];
  } catch {
    t.done();
    demoteLane(laneOf(url));
    return null;
  }
}

export interface PhotoSyncResult {
  pushed: number;
  pulled: number;
  deleted: number;
  failed: number;
}

let inFlight: Promise<PhotoSyncResult> | null = null;
let lastAt = 0;

/**
 * 和服务端对一次账：补传没上去的、拉回这台设备没见过的、补删掉的那些。
 *
 * force=true 用于「立即同步」按钮；平时的调用会被 SYNC_GAP 挡住，
 * 因为照片清单拉一次要读几十上百个小 json，来回切页面就刷一遍没必要。
 */
export async function syncPhotos(force = false): Promise<PhotoSyncResult> {
  const zero: PhotoSyncResult = { pushed: 0, pulled: 0, deleted: 0, failed: 0 };
  if (!remoteAvailable() || !getToken()) return zero;
  if (inFlight) return inFlight;
  if (!force && Date.now() - lastAt < SYNC_GAP) return zero;

  inFlight = (async function (): Promise<PhotoSyncResult> {
    const r: PhotoSyncResult = { pushed: 0, pulled: 0, deleted: 0, failed: 0 };

    /* 1. 先把欠的删除补上。放在补传之前：不然「刚删了又被传上去」
          这种顺序错误会让删掉的照片复活一次。 */
    const dels = delQueue();
    if (dels.length) {
      const d = await postJson('/api/files/del', { ids: dels }, 20000);
      if (d && d.ok) {
        r.deleted = Number(d.deleted) || dels.length;
        setDelQueue([]);
      }
    }

    /* 2. 补传。只挑「本机有原图、服务端还没有」的那些。 */
    let locals: FileRec[] = [];
    try {
      locals = await readAll<FileRec>('files');
    } catch {
      locals = [];
    }
    const queued = delQueue();
    for (let i = 0; i < locals.length; i++) {
      const rec = locals[i];
      if (rec.remote || !rec.blob || queued.indexOf(rec.id) >= 0) continue;
      if (await pushOne(rec)) r.pushed += 1;
      else r.failed += 1;
    }

    /* 3. 拉清单。服务端是「这一家有哪些照片」的唯一答案：
          第一次在新手机上登录时，本地一条都没有，靠这一步把缩略图之外
          的元数据补齐，时间轴上的角标也就对了。 */
    const remote = await fetchList();
    if (remote) {
      const known: Record<string, boolean> = {};
      for (let i = 0; i < locals.length; i++) known[locals[i].id] = true;
      for (let i = 0; i < remote.length; i++) {
        const m = remote[i];
        if (!m || !m.id || known[m.id]) continue;
        if (delQueue().indexOf(m.id) >= 0) continue;
        try {
          await write('files', {
            id: m.id,
            nodeId: m.nodeId || '',
            at: m.at || '',
            name: m.name || '报告单',
            mime: 'image/jpeg',
            size: Number(m.size) || 0,
            w: Number(m.w) || 0,
            h: Number(m.h) || 0,
            remote: true,
          });
          r.pulled += 1;
        } catch {
          /* 单条写不进去不该中断整轮 */
        }
      }
    }

    lastAt = Date.now();
    return r;
  })();

  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

/**
 * 拿一张照片的字节：本机有就本机给，没有就去服务端要。
 *
 * 缩略图拿到之后写回 IndexedDB —— 它是「不联网也能看见有几张单子」的前提。
 * 原图故意不写回：写回就等于又把 MB 级的东西搬回手机，白改一场。
 */
export async function photoBytes(id: string, thumb: boolean, known?: FileRec): Promise<Blob | null> {
  const rec = known || null;
  const local = rec ? (thumb ? rec.thumb : rec.blob) : undefined;
  if (local) return local;

  if (!remoteAvailable() || !getToken()) return null;
  const url = apiUrl('/api/files/' + encodeURIComponent(id) + (thumb ? '?t=1' : ''));
  const t = timeoutSignal(thumb ? 20000 : 45000);
  try {
    const resp = await fetch(url, { headers: authHeader(), signal: t.signal });
    t.done();
    if (!resp.ok) return null;
    const b = await resp.blob();
    if (!b || !b.size) return null;
    if (thumb) {
      try {
        await write('files', Object.assign({}, rec || { id: id, nodeId: '', at: '', name: '', mime: 'image/jpeg', size: 0, w: 0, h: 0 }, { thumb: b, remote: true }));
      } catch {
        /* 缓存写不进去不影响这次显示 */
      }
    }
    return b;
  } catch {
    t.done();
    demoteLane(laneOf(url));
    return null;
  }
}

/* ---------------------------------------------------------------- 对外 */

export interface AddResult {
  ok: number;
  /** 每张失败的原因，直接显示给用户，不吞掉 */
  fail: string[];
}

/** 存一组照片到某个节点，然后丢到后台去上传。逐张处理：一张解不开不该拖垮其余几张。 */
export async function addPhotos(nodeId: string, files: File[]): Promise<AddResult> {
  if (blockWrite('报告单照片')) return { ok: 0, fail: [] };
  const out: AddResult = { ok: 0, fail: [] };
  if (!files.length) return out;

  const existing = await listPhotos(nodeId);
  let room = PHOTOS_PER_NODE - existing.length;
  if (room <= 0) {
    out.fail.push('这个节点已满 ' + PHOTOS_PER_NODE + ' 张，先删掉一张再传');
    return out;
  }

  for (let i = 0; i < files.length; i++) {
    if (room <= 0) {
      out.fail.push('一次最多 ' + PHOTOS_PER_NODE + ' 张，后面的没有存');
      break;
    }
    const f = files[i];
    if (f.type && f.type.indexOf('image/') !== 0) {
      out.fail.push(f.name + '：不是图片');
      continue;
    }
    try {
      const src = await decode(f);
      const full = await render(src, FULL_EDGE, FULL_Q);
      const thumb = await render(src, THUMB_EDGE, THUMB_Q);
      const rec: FileRec = {
        id: newId(),
        nodeId: nodeId,
        /* 存到分钟：同一天传两张，列表里能看出先后 */
        at: nowISO(),
        name: f.name || '报告单',
        mime: 'image/jpeg',
        size: full.blob.size,
        w: full.w,
        h: full.h,
        blob: full.blob,
        thumb: thumb.blob,
        remote: false,
      };
      await write('files', rec);
      out.ok += 1;
      room -= 1;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '存不进去';
      /* 配额满了要给的是「怎么办」，不是英文错误名 */
      const quota = e instanceof Error && (e.name === 'QuotaExceededError' || msg.indexOf('Quota') >= 0);
      out.fail.push(f.name + '：' + (quota ? '本机存储空间不足，删几张旧照片再试' : msg === '打不开' ? '这张图浏览器解不开，换 JPEG 再试' : msg));
      if (quota) break;
    }
  }
  /* 存完立刻返回，上传在后台跑。
     用户刚拍完十二张单子，界面不该在这里转一分钟——他关心的是「存住了没有」，
     而「上传」失败一次也不会丢东西，下次同步会补。 */
  if (out.ok) void syncPhotos(true).catch(function () {});
  return out;
}

/** 某个节点下的照片，按时间正序 */
export async function listPhotos(nodeId: string): Promise<FileRec[]> {
  const list = await readIndex<FileRec>('files', 'by_node', nodeId);
  return list.sort(function (a, b) {
    return a.at < b.at ? -1 : a.at > b.at ? 1 : 0;
  });
}

/**
 * 删一张。本机立刻没了、服务端随后跟上。
 *
 * 先记一笔待删再动手：离线时删掉的照片，如果只在本地消失，
 * 下次同步会把它当「本机没传上去的」又推一遍——删了又回来，最吓人。
 */
export async function removePhoto(id: string): Promise<void> {
  if (blockWrite('报告单照片')) return;
  queueDelete(id);
  await del('files', id);
  void syncPhotos(true).catch(function () {});
}

/** 每个节点有几张（时间轴上的小角标用），不读 blob */
export async function photoCounts(): Promise<Record<string, number>> {
  return countByIndex('files', 'by_node');
}
