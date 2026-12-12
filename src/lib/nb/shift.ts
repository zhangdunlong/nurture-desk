/**
 * 夜班交班小结：把一段时间里的记录压成「下一个人接手就能看懂」的一段话。
 * 只做汇总与转述，不做判断、不给建议；异常一律指向已有的红线。
 */
import { dayAge, dayKeyOf, METHOD_LABEL, siteLabel, tempBand, type DiaperLike, type FeedLike, type JaundiceLike, type JaundiceSite, type TempLike } from './core';

export interface ShiftFeed extends FeedLike {
  at: string;
}
export interface ShiftWeight {
  at: string;
  grams: number;
}

export interface ShiftInput {
  /** 统计截止时刻（一般就是现在） */
  now: string;
  /** 回看多少小时 */
  hours: number;
  bornAt: string;
  birthWeightG?: number;
  feeds: ShiftFeed[];
  diapers: DiaperLike[];
  temps: TempLike[];
  jaundices: JaundiceLike[];
  weights: ShiftWeight[];
  /** 这段时间内命中的红线文案（由 evalRedFlags 传入，本模块不重复判定） */
  hits?: string[];
}

export interface ShiftSummary {
  from: string;
  to: string;
  hours: number;
  ageDay: number;
  feedCount: number;
  breastCount: number;
  bottleEbm: number;
  formula: number;
  totalMin: number;
  lastFeedAt?: string;
  wet: number;
  stool: number;
  paleStool: boolean;
  tempLast?: TempLike;
  tempMax?: number;
  tempMin?: number;
  jaundiceSite?: JaundiceSite;
  weightG?: number;
  lossPct?: number;
  hits: string[];
  /** 可直接复制到微信的一段话 */
  text: string;
}

function hm(iso: string): string {
  return String(iso || '').slice(11, 16);
}

function mdhm(iso: string): string {
  const s = String(iso || '');
  return s.length >= 16 ? s.slice(5, 10) + ' ' + s.slice(11, 16) : s;
}

function mins(f: FeedLike): number {
  const l = Number(f.leftMin) || 0;
  const r = Number(f.rightMin) || 0;
  if (l + r > 0) return l + r;
  if (f.at && f.endAt) {
    const d = (new Date(f.endAt).getTime() - new Date(f.at).getTime()) / 60000;
    return d > 0 && d < 180 ? Math.round(d) : 0;
  }
  return 0;
}

export function shiftSummary(input: ShiftInput): ShiftSummary {
  const to = input.now;
  const fromMs = new Date(to).getTime() - input.hours * 3600000;
  const inWindow = function (at: string): boolean {
    const t = new Date(at.length <= 10 ? at + 'T12:00' : at).getTime();
    return t >= fromMs && t <= new Date(to).getTime() + 60000;
  };

  const feeds = input.feeds.filter(function (f) {
    return inWindow(f.at);
  });
  const diapers = input.diapers.filter(function (d) {
    return inWindow(d.at);
  });
  const temps = input.temps
    .filter(function (t) {
      return inWindow(t.at);
    })
    .sort(function (a, b) {
      return a.at < b.at ? -1 : 1;
    });

  let breastCount = 0;
  let bottleEbm = 0;
  let formula = 0;
  let totalMin = 0;
  feeds.forEach(function (f) {
    if (f.method === 'breast') breastCount += 1;
    else if (f.method === 'bottle_ebm') bottleEbm += 1;
    else if (f.method === 'formula') formula += 1;
    else if (f.method === 'mixed') {
      breastCount += 1;
      formula += 1;
    }
    totalMin += mins(f);
  });

  let wet = 0;
  let stool = 0;
  let paleStool = false;
  diapers.forEach(function (d) {
    if (d.wet || d.kind === 'urine' || d.kind === 'mixed') wet += 1;
    if (d.kind === 'stool' || d.kind === 'mixed') {
      stool += 1;
      if (d.stoolColor === 'pale') paleStool = true;
    }
  });

  const tempLast = temps.length ? temps[temps.length - 1] : undefined;
  let tempMax: number | undefined;
  let tempMin: number | undefined;
  temps.forEach(function (t) {
    if (tempMax === undefined || t.celsius > tempMax) tempMax = t.celsius;
    if (tempMin === undefined || t.celsius < tempMin) tempMin = t.celsius;
  });

  const js = input.jaundices
    .filter(function (j) {
      return inWindow(j.at);
    })
    .sort(function (a, b) {
      return a.at < b.at ? -1 : 1;
    });
  const lastJ = js.length ? js[js.length - 1] : undefined;

  const ws = input.weights
    .filter(function (w) {
      return inWindow(w.at);
    })
    .sort(function (a, b) {
      return a.at < b.at ? -1 : 1;
    });
  const lastW = ws.length ? ws[ws.length - 1] : undefined;

  const ageDay = dayAge(input.bornAt, dayKeyOf(to));
  let lossPct: number | undefined;
  if (lastW && input.birthWeightG) {
    lossPct = Math.round(((input.birthWeightG - lastW.grams) / input.birthWeightG) * 1000) / 10;
  }

  const lines: string[] = [];
  lines.push('【夜班交班】' + mdhm(fromDateStr(fromMs)) + ' → ' + mdhm(to) + '（' + input.hours + ' 小时）');
  lines.push('宝宝：出生第 ' + ageDay + ' 天' + (input.bornAt ? '（' + String(input.bornAt).slice(5, 10).replace('-', '/') + ' ' + hm(input.bornAt) + ' 出生）' : ''));
  lines.push(
    '喂养：' +
      feeds.length +
      ' 次' +
      (feeds.length
        ? '（亲喂 ' + breastCount + ' · 瓶喂母乳 ' + bottleEbm + ' · 配方 ' + formula + '）' +
          (totalMin > 0 ? '，累计 ' + totalMin + ' 分钟' : '') +
          (feeds.length ? '，最后一次 ' + hm(feeds[feeds.length - 1].at) : '')
        : '')
  );
  lines.push('尿便：尿 ' + wet + ' 次 · 便 ' + stool + ' 次' + (paleStool ? '（出现陶土色便，需就诊）' : ''));
  let tempLine = '体温：这段时间没测';
  if (tempLast) {
    const band = tempBand(tempLast.celsius);
    tempLine = '体温：最近 ' + tempLast.celsius.toFixed(1) + '℃（' + hm(tempLast.at) + '）';
    if (band === 'fever') tempLine += '，达到 38℃ 发热线';
    else if (band === 'warm') tempLine += '，偏高待复测';
    else if (band === 'low') tempLine += '，低于 36℃';
    if (tempMin !== undefined && tempMax !== undefined && temps.length > 1) {
      tempLine += '；区间 ' + tempMin.toFixed(1) + '–' + tempMax.toFixed(1) + '℃，共测 ' + temps.length + ' 次';
    }
  }
  lines.push(tempLine);
  lines.push(
    '黄疸：' + (lastJ ? '最近 ' + siteLabel(lastJ.site) + '（' + String(lastJ.at).slice(5, 10) + '）' : '这段时间没打卡')
  );
  lines.push(
    '体重：' + (lastW ? lastW.grams + 'g' + (lossPct !== undefined ? '（较出生 ' + (lossPct > 0 ? '−' + lossPct : '+' + Math.abs(lossPct)) + '%）' : '') : '这段时间没称')
  );
  lines.push('红线：' + (input.hits && input.hits.length ? input.hits.join('；') : '无'));
  lines.push('');
  lines.push('以上为记录汇总，不构成诊断；异常以面诊为准。');

  return {
    from: fromDateStr(fromMs),
    to: to,
    hours: input.hours,
    ageDay: ageDay,
    feedCount: feeds.length,
    breastCount: breastCount,
    bottleEbm: bottleEbm,
    formula: formula,
    totalMin: totalMin,
    lastFeedAt: feeds.length ? feeds[feeds.length - 1].at : undefined,
    wet: wet,
    stool: stool,
    paleStool: paleStool,
    tempLast: tempLast,
    tempMax: tempMax,
    tempMin: tempMin,
    jaundiceSite: lastJ ? lastJ.site : undefined,
    weightG: lastW ? lastW.grams : undefined,
    lossPct: lossPct,
    hits: input.hits || [],
    text: lines.join('\n'),
  };
}

function fromDateStr(ms: number): string {
  const d = new Date(ms);
  const p = function (x: number) {
    return x < 10 ? '0' + x : String(x);
  };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/** 喂养方式在交班文案里的短标签 */
export function feedTag(f: FeedLike): string {
  return f.method ? METHOD_LABEL[f.method] : '未标记';
}
