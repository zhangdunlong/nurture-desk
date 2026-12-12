/** 本地优先仓储：IndexedDB，单库多 store。无第三方依赖，兼容 WebView 83。 */

export interface Ev<T = Record<string, unknown>> {
  id: string;
  type: string;
  at: string;
  endAt?: string;
  payload: T;
  note?: string;
  source: 'manual' | 'import' | 'seed';
  createdAt: string;
  updatedAt: string;
  deviceId: string;
  deletedAt?: string;
  /** 双亲协作：这条记录是谁写的（服务端在写入时补，客户端只读） */
  by?: string;
  /** 署名时间，与 by 成对出现 */
  byAt?: string;
  /**
   * 这条记录属于哪个宝宝。**默认不写**——单宝宝（绝大多数家庭）时留空，
   * 旧的导出/备份里没有这个字段也照样能读、能合并。
   * 只有档案里登记了第二个孩子（双胎/二胎）时，写入才会带上它，
   * 界面再按它把喂养、睡眠、尿便分开算。提前埋好字段，是为了将来加多宝切换时
   * 不用迁移历史数据——迁移历史记录是不可逆操作，能不做就不做。
   */
  babyId?: string;
}

export type NbBirthInfo = {
  bornAt: string;
  birthWeightG: number;
  deliveryMode: 'vaginal' | 'csection';
  birthLengthCm?: number;
  gestWeeks?: number;
};

/**
 * 家里的一个孩子。只有双胎 / 二胎家庭才会有第二条，单宝宝时整个数组为空。
 *
 * 为什么出生信息挂在孩子身上、而不是继续放 profile.nbBirth：
 * 双胎里哥哥 3200 g、妹妹 2600 g，「较出生 −6%」如果拿哥哥的出生体重去衡量妹妹，
 * 体重下降会算成上涨，一张图直接读错方向。分开存是唯一不会错的分法。
 */
export type BabyInfo = {
  id: string;
  /** 家里怎么叫。可以只写「二宝」，显示在「我的」和记录页顶栏 */
  name: string;
  /** 与 birth.bornAt 同值；单独留一份，列表里排序、算日龄时不必进 birth 结构 */
  bornAt?: string;
  /** 这个孩子自己的出生信息；没录过就是空，新生儿页会引导补录 */
  birth?: NbBirthInfo;
};

/** 分娩与产褥（/birth）的分娩记录；与 NbBirthInfo 独立，通过出生时间对齐 */
export type BirthInfo = {
  /** 分娩时刻（精确到分钟，本地时间） */
  at: string;
  mode: 'vaginal' | 'csection' | 'assisted';
  babyWeightG?: number;
  gaWeeks?: number;
  gaDays?: number;
  /** 产房记录的出血量（ml） */
  bloodLossMl?: number;
  perineum?: 'none' | 'grade1' | 'grade2' | 'episiotomy';
};

/**
 * 取名页的「已知信息」：姓氏、用字倾向、家里定的辈分字、挑中的备选名字。
 *
 * 为什么放进档案、而不是继续只留 localStorage：
 * 这些是家里已经定下来的事实（姓什么、按辈分排哪个字），换台设备、换个人登录
 * 都该看到同一份。留在 localStorage 里就成了一台设备一份 —— 手机上填完，
 * 平板上还得重填一遍，而且清缓存就没了。
 *
 * 也刻意不放进 events：它不是「某个时刻发生的一件事」，没有发生时间；
 * 混进时间轴既排不出位置，也会被按 updatedAt 合并的逻辑当成记录互相覆盖。
 */
export type NamePrefs = {
  /** 姓氏，1–2 字（复姓如「欧阳」） */
  surname?: string;
  /** 用字倾向：只决定从哪些字里挑，不改四柱 */
  gender?: 'boy' | 'girl' | 'any';
  /** 家里定的辈分字，单字。留空表示不指定 */
  gen?: string;
  /** 挑中的备选名字（不含姓），按加入顺序，最多 MAX_PICKS 条 */
  picks?: string[];
  /**
   * 这一段最后一次写入的时间。
   *
   * 它的唯一用途是区分「用户把姓氏清空了」和「从来没写过这一份」：
   * 两者都是空字符串，没有时间戳就只能靠猜，猜错的表现是——用户清掉姓氏，
   * 刷新后又从本机旧值里长回来。有这个戳就只认「写过」这一条路。
   */
  at?: string;
};

export type Profile = {
  lmp: string;
  eddSource: 'lmp' | 'edd' | 'us';
  customEdd?: string;
  usDate?: string;
  usWeeks?: number;
  usDays?: number;
  eddHistory: { at: string; from: string; to: string; reason: string; by: string }[];
  deviceName: string;
  /** 孕前体重（kg）与身高（cm）：只用来算 BMI 与推荐增重区间，不参与孕周推算 */
  preWeightKg?: number;
  heightCm?: number;
  /** 分娩产褥模块使用；未分娩时为空 */
  birth?: BirthInfo;
  /**
   * 家里有几个孩子。只有双胎/二胎家庭才会 >1，单宝宝时整个数组为空，
   * 所有逻辑继续走「没有 babyId 就是唯一那个宝宝」的老路径。
   */
  babies?: BabyInfo[];
  /** 当前正在记录的那个宝宝；为空表示单宝宝，不需要区分 */
  activeBabyId?: string;
  /**
   * 当前宝宝出生信息的镜像。**页面不要再直接读它**——用 store 的 birthOf()。
   * 留这一份是为了：老代码、导出备份、以及只认得这个字段的旧客户端还能读到出生日期。
   */
  nbBirth?: NbBirthInfo;
  /** 取名页的已知信息（姓氏、辈分字、备选）；随账号同步，见 NamePrefs 的注释 */
  naming?: NamePrefs;
  /** 最近一次修改时间，用于跨设备比较（旧数据无此字段） */
  updatedAt?: string;
};

/**
 * 一件附件（产检报告单照片）。
 *
 * 从「两样都留在本机」改成「原图在服务端，本机只留缩略图」之后，三个字段
 * 都可缺了，各自的含义要分清：
 *   · thumb  缩略图（360 边）。**尽量留着** —— 列表靠它立刻画出来，
 *            不联网也能看见「那次产检有几张单子」。
 *   · blob   原图。上云成功后会被删掉，留空；离线/仅本机模式下才有。
 *   · remote 服务端已经有这一张。false = 还没传上去，同步时要补传。
 */
export interface FileRec {
  id: string;
  /** 挂在哪个对象上。目前只有产检节点 id，将来也可以挂到就诊记录上 */
  nodeId: string;
  at: string;
  name: string;
  mime: string;
  /** 原图字节数（压缩后的） */
  size: number;
  w: number;
  h: number;
  blob?: Blob;
  thumb?: Blob;
  remote?: boolean;
}

const DB_NAME = 'nurture';
/**
 * v2 起多一个 files store（产检报告照片）。
 * 升版本只加表、不改老表结构——老库里 events/profile/kv 原样保留，
 * onupgradeneeded 里逐个 contains 判断，从 v1 升上来和全新安装走同一条路径。
 */
const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = function () {
      const db = req.result;
      if (!db.objectStoreNames.contains('events')) {
        const s = db.createObjectStore('events', { keyPath: 'id' });
        s.createIndex('by_at', 'at');
        s.createIndex('by_type_at', ['type', 'at']);
      }
      if (!db.objectStoreNames.contains('profile')) db.createObjectStore('profile', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
      /* 附件单独一张表：照片动辄几百 KB，混进 events 会让每次同步、每次备份
         都把整份图片数据搬一遍。分开存，事件流里只留「这个节点有照片」这件事。 */
      if (!db.objectStoreNames.contains('files')) {
        const f = db.createObjectStore('files', { keyPath: 'id' });
        f.createIndex('by_node', 'nodeId');
        f.createIndex('by_at', 'at');
      }
    };
    req.onsuccess = function () {
      req.result.onversionchange = function () {
        req.result.close();
        dbPromise = null;
      };
      resolve(req.result);
    };
    req.onerror = function () {
      dbPromise = null;
      reject(req.error || new Error('打开数据库失败'));
    };
  });
  return dbPromise;
}

function tx(db: IDBDatabase, store: string, mode: IDBTransactionMode): IDBObjectStore {
  return db.transaction(store, mode).objectStore(store);
}

export async function readAll<T = Ev>(store: string): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = tx(db, store, 'readonly').getAll();
    req.onsuccess = function () {
      resolve((req.result || []) as T[]);
    };
    req.onerror = function () {
      reject(req.error);
    };
  });
}

export async function write(store: string, value: unknown): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = tx(db, store, 'readwrite').put(value);
    req.onsuccess = function () {
      resolve();
    };
    req.onerror = function () {
      reject(req.error);
    };
  });
}

/**
 * 真删一行（不是打 deletedAt）。只给「永久删除」用：
 * 撤销一次还能从回收站拿回来，但真删之后库里就再也找不到这条了。
 */
export async function del(store: string, key: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = tx(db, store, 'readwrite').delete(key);
    req.onsuccess = function () {
      resolve();
    };
    req.onerror = function () {
      reject(req.error);
    };
  });
}

export async function writeMany(events: Ev[]): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction('events', 'readwrite');
    const s = t.objectStore('events');
    for (let i = 0; i < events.length; i++) s.put(events[i]);
    t.oncomplete = function () {
      resolve();
    };
    t.onerror = function () {
      reject(t.error);
    };
  });
}

/**
 * 按索引取一组记录（例如某个节点下的全部照片）。
 * 只取需要的键，不做全表扫描——附件表可能有几十条，全表读会把所有 blob 都拉进内存。
 */
export async function readIndex<T>(store: string, index: string, key: string): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).index(index).getAll(key);
    req.onsuccess = function () {
      resolve((req.result || []) as T[]);
    };
    req.onerror = function () {
      reject(req.error);
    };
  });
}

/**
 * 按索引数每个键有几条（不读 blob）。
 * 用 keyCursor 而不是 getAll：时间轴要显示「3 张报告单」，
 * 为此把 3 张图几百 KB 读进内存只为数个数，不划算。
 */
export async function countByIndex(store: string, index: string): Promise<Record<string, number>> {
  const db = await openDB();
  const out: Record<string, number> = {};
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).index(index).openKeyCursor();
    req.onsuccess = function () {
      const c = req.result;
      if (!c) {
        resolve(out);
        return;
      }
      const k = String(c.key);
      out[k] = (out[k] || 0) + 1;
      c.continue();
    };
    req.onerror = function () {
      reject(req.error);
    };
  });
}

export async function clearAll(): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const stores = ['events', 'profile', 'kv'];
    /* files 是 v2 才有的表。正常升级后一定存在，这里仍做一次判断：
       某个浏览器卡在旧连接上没升成功时，宁可少清一张表，也不要整笔清空失败。 */
    if (db.objectStoreNames.contains('files')) stores.push('files');
    const t = db.transaction(stores, 'readwrite');
    for (let i = 0; i < stores.length; i++) t.objectStore(stores[i]).clear();
    t.oncomplete = function () {
      resolve();
    };
    t.onerror = function () {
      reject(t.error);
    };
  });
}
