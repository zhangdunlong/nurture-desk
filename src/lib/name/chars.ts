/**
 * 取名候选字库 —— 民俗用字，按偏旁 / 字义归五行
 *
 * 说明（必须照实讲）：
 * - 字的五行归属没有统一标准，常见有「偏旁五行」「字义五行」「音韵五行」三派，
 *   同一字在不同流派下可能不同。本表按偏旁 + 字义归类，只作搭配参考。
 * - 音调取普通话四声，用于避开同调连读；方言读音、连读谐音在本机无法穷尽，
 *   所以本站不出「这个名字好不好」的结论。
 * - 不收生僻字、多音字、易被误读的字。
 * - `g` 是「用字倾向」：m 偏男孩、f 偏女孩、不写表示两边都常见。
 *   这是民俗习惯上的语感，不是规定 —— 界面上仍留「不限」这一档。
 */

import type { Wx } from './bazi';

/** 用字倾向：m 偏男、f 偏女；缺省 = 中性 */
export type CharGender = 'm' | 'f';

export interface NameChar {
  /** 字 */
  c: string;
  /** 拼音（不带声调） */
  py: string;
  /** 声调 1–4 */
  tone: number;
  /** 一句字义 */
  mean: string;
  /** 用字倾向，缺省为中性 */
  g?: CharGender;
}

/** 按五行分组的候选字 */
export const CHARS: Record<Wx, NameChar[]> = {
  木: [
    { c: '林', py: 'lin', tone: 2, mean: '成片的树，取生长、成材之意', g: 'm' },
    { c: '桐', py: 'tong', tone: 2, mean: '梧桐，古时以为良木' },
    { c: '楠', py: 'nan', tone: 2, mean: '楠木，木质坚密' },
    { c: '楷', py: 'kai', tone: 3, mean: '楷树，引申为榜样', g: 'm' },
    { c: '榆', py: 'yu', tone: 2, mean: '榆树，生命力强' },
    { c: '芷', py: 'zhi', tone: 3, mean: '白芷，香草名', g: 'f' },
    { c: '若', py: 'ruo', tone: 4, mean: '如同、顺从，语感轻', g: 'f' },
    { c: '芸', py: 'yun', tone: 2, mean: '芸香草，也指众多', g: 'f' },
    { c: '槿', py: 'jin', tone: 3, mean: '木槿，朝开暮落的花木', g: 'f' },
    { c: '栩', py: 'xu', tone: 3, mean: '生动，如「栩栩」', g: 'm' },
    { c: '荣', py: 'rong', tone: 2, mean: '草木茂盛', g: 'm' },
    { c: '杉', py: 'shan', tone: 1, mean: '杉树，挺拔耐寒' },
    { c: '柏', py: 'bai', tone: 3, mean: '柏树，四季常青', g: 'm' },
    { c: '芮', py: 'rui', tone: 4, mean: '草初生的样子', g: 'f' },
    { c: '茉', py: 'mo', tone: 4, mean: '茉莉，取清芬之意', g: 'f' },
  ],
  火: [
    { c: '晴', py: 'qing', tone: 2, mean: '天无云，取明朗之意', g: 'f' },
    { c: '曦', py: 'xi', tone: 1, mean: '早晨的阳光', g: 'f' },
    { c: '昭', py: 'zhao', tone: 1, mean: '明亮、显明', g: 'm' },
    { c: '昕', py: 'xin', tone: 1, mean: '天将亮时', g: 'f' },
    { c: '暖', py: 'nuan', tone: 3, mean: '温暖', g: 'f' },
    { c: '晗', py: 'han', tone: 2, mean: '天将明的时刻', g: 'f' },
    { c: '昀', py: 'yun', tone: 2, mean: '日光' },
    { c: '旭', py: 'xu', tone: 4, mean: '初升的太阳', g: 'm' },
    { c: '旸', py: 'yang', tone: 2, mean: '日出、晴明', g: 'm' },
    { c: '灿', py: 'can', tone: 4, mean: '光彩鲜明' },
    { c: '烨', py: 'ye', tone: 4, mean: '火光盛', g: 'm' },
    { c: '煜', py: 'yu', tone: 4, mean: '照耀', g: 'm' },
    { c: '曜', py: 'yao', tone: 4, mean: '日光、照耀', g: 'm' },
    { c: '熙', py: 'xi', tone: 1, mean: '光明、和乐' },
  ],
  土: [
    { c: '坤', py: 'kun', tone: 1, mean: '大地，也指柔顺承载', g: 'm' },
    { c: '培', py: 'pei', tone: 2, mean: '培土、培育', g: 'm' },
    { c: '岚', py: 'lan', tone: 2, mean: '山间雾气', g: 'f' },
    { c: '岳', py: 'yue', tone: 4, mean: '高大的山', g: 'm' },
    { c: '均', py: 'jun', tone: 1, mean: '均匀、公平' },
    { c: '峻', py: 'jun', tone: 4, mean: '高大、严整', g: 'm' },
    { c: '屹', py: 'yi', tone: 4, mean: '直立不动', g: 'm' },
    { c: '屿', py: 'yu', tone: 3, mean: '小岛', g: 'f' },
    { c: '辰', py: 'chen', tone: 2, mean: '地支之一，也指日月星辰' },
    { c: '远', py: 'yuan', tone: 3, mean: '距离长、志向远', g: 'm' },
    { c: '城', py: 'cheng', tone: 2, mean: '城郭，取稳固之意', g: 'm' },
    { c: '垚', py: 'yao', tone: 2, mean: '土高起的样子', g: 'm' },
    { c: '婉', py: 'wan', tone: 3, mean: '和顺、美好', g: 'f' },
    { c: '娅', py: 'ya', tone: 4, mean: '姐妹之间的连称', g: 'f' },
    { c: '堇', py: 'jin', tone: 3, mean: '堇菜，一种可食的野菜', g: 'f' },
  ],
  金: [
    { c: '铭', py: 'ming', tone: 2, mean: '刻字记事，取记住之意', g: 'm' },
    { c: '钧', py: 'jun', tone: 1, mean: '古代重量单位，取持重之意', g: 'm' },
    { c: '锐', py: 'rui', tone: 4, mean: '锋利、敏锐', g: 'm' },
    { c: '锦', py: 'jin', tone: 3, mean: '有花纹的丝织品' },
    { c: '铮', py: 'zheng', tone: 1, mean: '金属相击声，取刚直之意', g: 'm' },
    { c: '钰', py: 'yu', tone: 4, mean: '珍宝' },
    { c: '铠', py: 'kai', tone: 3, mean: '护身的甲', g: 'm' },
    { c: '铎', py: 'duo', tone: 2, mean: '古代大铃', g: 'm' },
    { c: '锴', py: 'kai', tone: 3, mean: '精好的铁', g: 'm' },
    { c: '铄', py: 'shuo', tone: 4, mean: '熔化金属，也指光明' },
    { c: '玥', py: 'yue', tone: 4, mean: '传说中的神珠', g: 'f' },
    { c: '珊', py: 'shan', tone: 1, mean: '珊瑚，取珍贵之意', g: 'f' },
    { c: '铃', py: 'ling', tone: 2, mean: '铃铛，取其清响', g: 'f' },
  ],
  水: [
    { c: '涵', py: 'han', tone: 2, mean: '包容、涵养' },
    { c: '沐', py: 'mu', tone: 4, mean: '洗沐，取受润泽之意' },
    { c: '沛', py: 'pei', tone: 4, mean: '水势大、充足', g: 'm' },
    { c: '沁', py: 'qin', tone: 4, mean: '水渗入，取清润之意', g: 'f' },
    { c: '溪', py: 'xi', tone: 1, mean: '山间小流', g: 'f' },
    { c: '澈', py: 'che', tone: 4, mean: '水清', g: 'm' },
    { c: '泽', py: 'ze', tone: 2, mean: '水聚之处，取恩泽之意', g: 'm' },
    { c: '润', py: 'run', tone: 4, mean: '滋润' },
    { c: '汐', py: 'xi', tone: 1, mean: '夜间的海潮', g: 'f' },
    { c: '霏', py: 'fei', tone: 1, mean: '雨雪飘飞的样子', g: 'f' },
    { c: '霖', py: 'lin', tone: 2, mean: '久雨，取甘霖之意' },
    { c: '沄', py: 'yun', tone: 2, mean: '水流转动', g: 'f' },
    { c: '洋', py: 'yang', tone: 2, mean: '广大、海之中心', g: 'm' },
    { c: '淳', py: 'chun', tone: 2, mean: '质朴、厚重', g: 'm' },
  ],
};

/** 五行不显的通用字：用于第二个字只求顺口时 */
export const NEUTRAL: NameChar[] = [
  { c: '安', py: 'an', tone: 1, mean: '安定' },
  { c: '宁', py: 'ning', tone: 2, mean: '安宁' },
  { c: '和', py: 'he', tone: 2, mean: '平和' },
  { c: '嘉', py: 'jia', tone: 1, mean: '美好' },
  { c: '知', py: 'zhi', tone: 1, mean: '知晓' },
  { c: '予', py: 'yu', tone: 3, mean: '给予' },
  { c: '亦', py: 'yi', tone: 4, mean: '也' },
  { c: '之', py: 'zhi', tone: 1, mean: '文言助词' },
  { c: '舒', py: 'shu', tone: 1, mean: '舒展、从容', g: 'f' },
  { c: '恒', py: 'heng', tone: 2, mean: '长久不变', g: 'm' },
];
