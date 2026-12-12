/**
 * 把「从 Excel 里复制出来的那片区域」解析成花费记录。
 *
 * 为什么是粘贴，而不是让用户选 .xlsx：
 *
 * 1. 手机上解析 xlsx 要带一整个 SheetJS（400KB+），而这个包的 core 才 228KB ——
 *    为了一个一年用十来次的功能，让每次打开应用的人都多下一份表格引擎，不值；
 * 2. Excel 里 Ctrl+C 复制出来的就是 TSV，单元格里带逗号也不会串列，比 CSV 稳；
 * 3. 用户看得见自己粘进去的东西再点确认，比「选了个文件然后等结果」更敢信。
 *
 * .csv 文本也认（另存为 CSV 之后整段粘进来），所以分隔符是自动判断的。
 *
 * 这份解析器刻意**不做**的两件事：
 *  - 不认识的行不猜，直接进 `skipped` 并给出原因。导入这事儿最怕「安静地少几条」——
 *    用户以为导完了，实际上汇总少了两百块，回头根本查不出是哪条。
 *  - 金额只走 lib/fee.ts 的 `parseFen`，这里不出现第二套数字解析。
 */
import { FEE_CATEGORIES, FEE_PAYS, isInsured, parseFen } from './fee';

export interface ImportRow {
  at: string;
  item: string;
  amountFen: number;
  /** 其中医保统筹付掉的（整数分）。表格里没有「统筹」列时是 0 */
  insFen: number;
  category: string;
  pay: string;
  note: string;
}

export interface ImportSkip {
  /** 在原文本里的行号（从 1 开始，含表头），方便用户回头看是哪行 */
  line: number;
  raw: string;
  reason: string;
}

export interface ParsedFeeTable {
  rows: ImportRow[];
  skipped: ImportSkip[];
  /** 认出来的列（中文名），界面上告诉用户「我读到了哪几列」 */
  cols: string[];
  /** 是不是「统筹 / 个账 / 现金」三列拆开记的那种表 */
  split: boolean;
  /** 整体失败时的原因（没找到表头之类）；有值就不要再管 rows */
  error: string;
}

/** 列名别名。左侧是内部键，右侧是可能出现的写法（已归一化：去空格、去括号、小写） */
const HEAD_ALIAS: Record<string, string[]> = {
  at: ['日期', '就诊日期', '检查日期', '产检日期', '时间', 'date'],
  item: ['项目', '项目名称', '收费项目', '费用项目', '名称', '明细', '内容', '费用明细', 'item'],
  amount: ['金额', '总计', '合计', '总额', '费用', '总费用', '总金额', 'amount', 'money'],
  ins: ['统筹', '医保统筹', '统筹支付', '统筹金额', '统筹基金'],
  acc: ['个账', '个人账户', '医保个账', '个账支付', '个人账户支付'],
  cash: ['现金', '自费', '现金支付', '自付', '现金金额', '自付金额'],
  category: ['类别', '分类', '类型', '费用类别', 'category'],
  pay: ['支付方式', '付款方式', '支付渠道', '支付', 'pay'],
  note: ['备注', '说明', 'note', 'remark'],
  hospital: ['医院', '就诊医院', '机构', '医院名称'],
};

/** 表头归一化：「统筹（元）」和「统筹 」和「统筹」是同一列 */
function normHead(s: string): string {
  return String(s === undefined || s === null ? '' : s)
    .replace(/[\s\u3000]/g, '')
    .replace(/[（(][^)）]*[)）]/g, '')
    .toLowerCase();
}

function p2(n: string | number): string {
  const v = String(n);
  return v.length < 2 ? '0' + v : v;
}

/** Excel 的 1900 日期序列号 → YYYY-MM-DD。基准是 1899-12-30（含 1900-02-29 那个假日的修正） */
function fromSerial(n: number): string {
  const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
  if (isNaN(d.getTime())) return '';
  return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate());
}

/**
 * 解析一个日期单元格。
 *
 * 认这几种：`2026-07-04`、`2026/7/4`、`2026.7.4`、`2026年7月4日`、`7/4`（补当年）、
 * 以及 Excel 的日期序列号（46207）。
 * 认不出来返回空串 —— 由调用方决定「继承上一行」还是「跳过」，这里不猜。
 */
export function parseYMDCell(raw: string, nowYear: number): string {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
  if (m) {
    const mm = parseInt(m[2], 10);
    const dd = parseInt(m[3], 10);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
    return m[1] + '-' + p2(mm) + '-' + p2(dd);
  }
  /* 只有月日：Excel 里手写「7/4」很常见。补当年，但日后跨年导入会差一年，
     所以界面上要提示「日期要写完整」。 */
  const md = s.match(/^(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*日?$/);
  if (md) {
    const mm = parseInt(md[1], 10);
    const dd = parseInt(md[2], 10);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
    return String(nowYear) + '-' + p2(mm) + '-' + p2(dd);
  }
  /* 日期序列号：只在 5 位数这个区间认（46207 = 2026-07-04）。
     1~999 这种多半是「序号」列串过来了，硬解释成 1900 年反而制造假数据。 */
  if (/^\d{5}$/.test(s)) {
    const n = parseInt(s, 10);
    if (n > 20000 && n < 80000) return fromSerial(n);
  }
  return '';
}

/** 一行的单元格切分。TSV 直接切，CSV 要认引号（引号里的分隔符不算） */
function splitLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (inQuote) {
      if (c === '"') {
        if (line.charAt(i + 1) === '"') {
          cur += '"';
          i++;
        } else {
          inQuote = false;
        }
      } else {
        cur += c;
      }
    } else if (c === '"') {
      inQuote = true;
    } else if (c === delim) {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

function countOf(s: string, ch: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s.charAt(i) === ch) n++;
  return n;
}

/** 找出表头行：第一个能匹配上 2 个以上已知列名的行 */
function findHead(
  lines: string[],
  delim: string
): { index: number; map: Record<string, number>; heads: string[] } | null {
  const limit = Math.min(lines.length, 8);
  for (let i = 0; i < limit; i++) {
    const cells = splitLine(lines[i], delim);
    const heads: string[] = [];
    for (let c = 0; c < cells.length; c++) heads.push(normHead(cells[c]));
    const map: Record<string, number> = {};
    let hit = 0;
    /* 先精确、再包含：精确匹配避免「统筹比例」抢走「统筹」的位置；
       包含匹配兜住「医保统筹金额（元）」这种加了前缀后缀的写法。 */
    (Object.keys(HEAD_ALIAS) as string[]).forEach(function (key) {
      const alias = HEAD_ALIAS[key];
      let idx = -1;
      for (let a = 0; a < alias.length && idx < 0; a++) {
        const j = heads.indexOf(alias[a]);
        if (j >= 0) idx = j;
      }
      if (idx < 0) {
        for (let a = 0; a < alias.length && idx < 0; a++) {
          for (let c = 0; c < heads.length; c++) {
            if (heads[c] && heads[c].indexOf(alias[a]) >= 0) {
              idx = c;
              break;
            }
          }
        }
      }
      if (idx >= 0) {
        map[key] = idx;
        hit++;
      }
    });
    /* 至少要有「项目」或「日期」之一，再加一个别的，才算表头 ——
       否则一行纯数据（项目名里恰好含「金额」两字）也会被当表头吞掉。 */
    const hasCore = map.item !== undefined || map.at !== undefined;
    /* 返回的是**原始表头文本**（不是归一化后的），因为要显示给用户看：
       他那张表写的是「总计」，界面上就该说认出了「总计」。 */
    if (hasCore && hit >= 2) return { index: i, map: map, heads: cells };
  }
  return null;
}

/** 把表里写的支付方式对到应用的固定枚举上。对不上就「其他」，不新造词 */
export function normPay(raw: string): string {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!s) return '';
  for (let i = 0; i < FEE_PAYS.length; i++) if (FEE_PAYS[i] === s) return s;
  if (/统筹|医保基金|报销/.test(s)) return '医保统筹';
  if (/个账|个人账户|医保卡|余额/.test(s)) return '医保个账';
  if (/微信|wechat|wx/i.test(s)) return '微信';
  if (/支付宝|alipay|花呗/i.test(s)) return '支付宝';
  if (/银行|卡|储蓄|信用|pos|刷卡/i.test(s)) return '银行卡';
  if (/现金|现付|自费|自付/.test(s)) return '现金';
  if (/商保|商业保险|保险/.test(s)) return '商业保险';
  return '其他';
}

/** 表里写的类别对到固定枚举；认不出就交给项目名去猜 */
export function normCategory(raw: string): string {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!s) return '';
  for (let i = 0; i < FEE_CATEGORIES.length; i++) if (FEE_CATEGORIES[i] === s) return s;
  if (/挂号|诊查|诊疗/.test(s)) return '挂号诊疗';
  if (/药|耗材|材料/.test(s)) return '药品耗材';
  if (/化验|检验/.test(s)) return '化验费';
  if (/检查|影像|超声/.test(s)) return '检查费';
  if (/交通|车/.test(s)) return '交通';
  if (/餐|食/.test(s)) return '营养餐食';
  if (/住院|押金/.test(s)) return '住院押金';
  return '';
}

/**
 * 按项目名猜类别。
 *
 * 顺序有讲究，不是随手排的：**越具体的越靠前**。
 * 「B超+黄体酮+滋阴育胎丸」这种一行混着检查和药，账单上主项是 B 超（占钱最多那项），
 * 所以检查类要排在药品前面；而「挂号（第二天）」必须由挂号吃下，不能落到检查费里。
 */
export function guessCategory(item: string): string {
  const s = String(item || '');
  if (/挂号|诊查|诊疗费/.test(s)) return '挂号诊疗';
  if (/交通|打车|油费|停车|地铁|公交/.test(s)) return '交通';
  if (/餐|饭|水果|牛奶|营养品/.test(s)) return '营养餐食';
  if (/住院|押金/.test(s)) return '住院押金';
  if (/彩超|B超|b超|超声|NT|nt|排畸|胎监|胎心|心电|糖耐|无创|SMA|唐|建档/i.test(s)) return '检查费';
  if (/血|尿|HCG|hcg|孕酮|雌|甲状腺|肝|肾|蛋白|抗A|抗B|化验|检验|DNA|维生素|微量/i.test(s))
    return '化验费';
  if (/药|丸|片|胶囊|颗粒|黄体酮|叶酸|钙|铁|膏|栓/.test(s)) return '药品耗材';
  return '检查费';
}

/** 0.00 这种在统筹列里非常多，`parseFen` 会返回 null（它不接受 0），这里按 0 算 */
function fenOr0(v: string): number {
  const n = parseFen(v);
  return n === null ? 0 : n;
}

function clip(s: string, n: number): string {
  const t = String(s || '');
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

/**
 * 解析整片文本。
 *
 * `nowYear` 用于补「只有月日」的日期，由调用方传入（默认取当前年），测试里可以钉死。
 */
export function parseFeeTable(text: string, nowYear?: number): ParsedFeeTable {
  const empty: ParsedFeeTable = { rows: [], skipped: [], cols: [], split: false, error: '' };
  const raw = String(text === undefined || text === null ? '' : text).replace(/\r\n?/g, '\n');
  if (!raw.trim()) {
    return { ...empty, error: '还没粘内容。' };
  }
  const lines = raw.split('\n').filter(function (l) {
    return l.trim() !== '';
  });
  if (!lines.length) return { ...empty, error: '还没粘内容。' };

  /* 分隔符：看前几行里制表符和逗号谁多。Excel 复制出来的必然是制表符，
     所以这个判断几乎总是走第一条路；CSV 兜底。 */
  let tabs = 0;
  let commas = 0;
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    tabs += countOf(lines[i], '\t');
    commas += countOf(lines[i], ',');
  }
  const delim = tabs >= commas && tabs > 0 ? '\t' : ',';

  const head = findHead(lines, delim);
  if (!head) {
    return {
      ...empty,
      error: '没找到表头。第一行要写列名，至少要有「项目」或「日期」，再加一列（如「金额」）。',
    };
  }
  const map = head.map;
  const year = nowYear && isFinite(nowYear) ? nowYear : new Date().getFullYear();

  const cols: string[] = [];
  const idxs: number[] = [];
  (Object.keys(map) as string[]).forEach(function (k) {
    idxs.push(map[k]);
  });
  idxs.sort(function (a, b) {
    return a - b;
  });
  for (let i = 0; i < idxs.length; i++) {
    const name = String(head.heads[idxs[i]] || '').trim();
    if (name && cols.indexOf(name) < 0) cols.push(name);
  }

  const split = map.ins !== undefined || map.acc !== undefined || map.cash !== undefined;
  const rows: ImportRow[] = [];
  const skipped: ImportSkip[] = [];
  let lastAt = '';

  function cell(cells: string[], key: string): string {
    const i = map[key];
    if (i === undefined || i >= cells.length) return '';
    const v = cells[i];
    return v === undefined || v === null ? '' : String(v).trim();
  }

  for (let i = head.index + 1; i < lines.length; i++) {
    const lineNo = i + 1;
    const cells = splitLine(lines[i], delim);
    const item = cell(cells, 'item');
    const atRaw = cell(cells, 'at');

    /* 整行都空（只有序号之类）就安静跳过，不算「跳过的行」——
       表格尾部常残留几行带序号的空行，报出来只会让人以为漏了几条 */
    const allEmpty = cells.every(function (c) {
      return String(c).trim() === '';
    });
    if (allEmpty) continue;
    if (!item) {
      /* 有日期没项目：多半是「一次就诊的抬头行」，日期要留给下面几行继承 */
      const d0 = parseYMDCell(atRaw, year);
      if (d0) lastAt = d0;
      continue;
    }

    let at = parseYMDCell(atRaw, year);
    if (at) {
      lastAt = at;
    } else {
      /* 日期只在一次就诊的第一行写，后面几行是空的 —— 继承上一行是这张表的
         真实结构，不是「猜」。但整表第一行就没日期的话，下面的记录没有归属，
         只能跳过并说明原因。 */
      at = lastAt;
    }
    if (!at) {
      skipped.push({ line: lineNo, raw: lines[i], reason: '日期空着，且上面没有可继承的日期' });
      continue;
    }

    const insFen = fenOr0(cell(cells, 'ins'));
    const accFen = fenOr0(cell(cells, 'acc'));
    const cashFen = fenOr0(cell(cells, 'cash'));
    const amtCell = cell(cells, 'amount');

    /* 金额的来源顺序：先看「总计」列，没有再用三段相加。
       两者都有但不等时以「总计」为准（那是账单认的数），差额靠备注留痕。 */
    let amountFen = 0;
    if (amtCell) {
      const p = parseFen(amtCell);
      amountFen = p === null ? 0 : p;
    }
    const splitSum = insFen + accFen + cashFen;
    if (!amountFen) amountFen = splitSum;
    if (!amountFen) {
      skipped.push({
        line: lineNo,
        raw: lines[i],
        reason: amtCell ? '金额读不出来（"' + amtCell + '"）' : '没有金额',
      });
      continue;
    }
    /* 统筹额不能超过总额：表里三段加起来大于总计（常见于总计那格漏了一行）时，
       夹住它，否则「自己付」会算成负数 */
    const ins = Math.min(insFen, amountFen);

    const noteBits: string[] = [];
    const hospital = cell(cells, 'hospital');
    if (hospital) noteBits.push(hospital);

    let pay = normPay(cell(cells, 'pay'));
    if (!pay) {
      if (split) {
        /* 自付那截挂到哪个渠道：两段都有就记占得多的那个，另一段写进备注。
           合并成一条是为了让明细保持「一行一笔」，代价是个账/现金之间的归属会粗一档 ——
           「自己付」的总额仍然精确，这是用户真正在看的数。 */
        if (cashFen > 0 && accFen > cashFen) pay = '医保个账';
        else if (cashFen > 0) pay = '现金';
        else if (accFen > 0) pay = '医保个账';
        else pay = '医保统筹';
        if (accFen > 0 && cashFen > 0) {
          /* 只补「另一条腿」，不要把两个渠道都再念一遍：
             明细行前面已经写了支付方式（「现金」），备注里再来一句「个账 2.28 + 现金 354.19」
             等于把同一件事说两遍，还总被 ellipsis 截成「个账 94.24 + 现...」。 */
          noteBits.push(
            pay === '医保个账' ? '另含现金 ' + (cashFen / 100).toFixed(2) : '另含个账 ' + (accFen / 100).toFixed(2)
          );
        }
      } else {
        pay = ins > 0 ? '医保统筹' : '现金';
      }
    }
    if (split && ins >= amountFen) pay = '医保统筹';

    let category = normCategory(cell(cells, 'category'));
    if (!category) category = guessCategory(item);

    const userNote = cell(cells, 'note');
    if (userNote) noteBits.push(userNote);

    rows.push({
      at: at,
      item: clip(item, 40),
      amountFen: amountFen,
      insFen: ins,
      category: category,
      pay: pay,
      note: clip(noteBits.join(' · '), 40),
    });
  }

  return { rows: rows, skipped: skipped, cols: cols, split: split, error: '' };
}

/** 导入前给用户看的合计 */
export function sumImport(rows: ImportRow[]): { total: number; ins: number; self: number; count: number } {
  let total = 0;
  let ins = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    total += r.amountFen;
    /* 跟 summarize 走同一条口径：`pay` 本身就是医保统筹 / 商保的，整笔都算统筹。
       预览里的三个数必须跟导进去之后看到的一模一样 ——
       预览说「自己付 ¥100」、导完变成 ¥200，用户就不敢再信这个功能一次。 */
    ins += isInsured(r.pay) ? r.amountFen : Math.min(r.insFen, r.amountFen);
  }
  return { total: total, ins: ins, self: total - ins, count: rows.length };
}
