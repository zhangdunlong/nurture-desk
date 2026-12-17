import { describe, expect, it } from 'vitest';
import {
  HOME_BASE_ORDER,
  LAYOUT_GROUPS,
  LAYOUT_MODULES,
  ROLE_TEMPLATES,
  STAGE_HOME_ORDER,
  adoptLocalUi,
  arrangeByGroup,
  cleanUi,
  emptyUi,
  hasUi,
  isConfigurable,
  isProtectedId,
  mergeUi,
  resolveView,
  uiStamp,
  type LayoutGroup,
  type StageKey,
  type UiDoc,
} from './core';
import { stageFor } from './stage';
import type { Profile } from '../../data/db';

const HOME_ITEMS = HOME_BASE_ORDER.map(function (id) {
  return { key: id };
});

function homeOrderOf(stage: StageKey, ui: UiDoc, username?: string): string[] {
  const v = resolveView({ stage: stage, ui: ui, username: username });
  return v.arrangeHome(HOME_ITEMS).map(function (x) {
    return x.key;
  });
}

describe('layout 默认与阶段', function () {
  it('全部模块都有分组且分组合法', function () {
    const keys = LAYOUT_GROUPS.map(function (g) {
      return g.key;
    });
    LAYOUT_MODULES.forEach(function (m) {
      expect(keys.indexOf(m.group)).toBeGreaterThanOrEqual(0);
    });
  });

  it('默认（通用角色）下全部入口可见、底栏与红线不可配置', function () {
    const stages: StageKey[] = ['pregnancy', 'postpartum', 'infant'];
    stages.forEach(function (st) {
      const v = resolveView({ stage: st, ui: emptyUi() });
      LAYOUT_MODULES.forEach(function (m) {
        expect(v.show(m.id)).toBe(true);
      });
    });
    expect(isConfigurable('nb')).toBe(true);
    expect(isConfigurable('home')).toBe(false);
    expect(isConfigurable('nb-red')).toBe(false);
    expect(isProtectedId('redflags')).toBe(true);
  });

  it('阶段顺序都覆盖全部 10 个首页入口，且默认按阶段排序', function () {
    const stages: StageKey[] = ['pregnancy', 'postpartum', 'infant'];
    stages.forEach(function (st) {
      const list = STAGE_HOME_ORDER[st];
      expect(list.slice().sort()).toEqual(HOME_BASE_ORDER.slice().sort());
      expect(homeOrderOf(st, emptyUi())).toEqual(list);
    });
  });

  it('侧栏分组顺序与默认项数不变（通用角色）', function () {
    const v = resolveView({ stage: 'pregnancy', ui: emptyUi() });
    const nb = v.arrange([{ key: 'nb' }, { key: 'nb-feed' }, { key: 'nb-sleep' }]);
    expect(nb.map(function (x) { return x.key; })).toEqual(['nb', 'nb-feed', 'nb-sleep']);
    const birth = v.arrange([{ key: 'birth' }, { key: 'birth-log' }, { key: 'birth-checkup' }]);
    expect(birth.length).toBe(3);
  });
});

describe('layout 角色模板', function () {
  it('月嫂模板收起敏感项但绝不收起受保护项', function () {
    const ui: UiDoc = {
      family: { overrides: {}, updatedAt: '' },
      users: { u1: { role: 'nanny', overrides: {}, updatedAt: '2026-12-17T01:00:00.000Z' } },
    };
    const v = resolveView({ stage: 'postpartum', ui: ui, username: 'u1' });
    expect(v.role).toBe('nanny');
    expect(v.show('birth')).toBe(false);
    expect(v.show('name')).toBe(false);
    expect(v.show('nb')).toBe(true);
    expect(v.show('nb-shift')).toBe(true);
    expect(v.show('nb-red')).toBe(true);
    expect(v.show('birth-know')).toBe(true);
    expect(v.show('redflags')).toBe(true);
    expect(v.show('coop')).toBe(true);
    expect(v.show('me')).toBe(true);
    // 保护名单内的 id 即使写进模板 hidden 也不生效
    const bad = JSON.parse(JSON.stringify(ROLE_TEMPLATES.nanny)) as { hidden: string[] };
    bad.hidden.push('nb-red');
    expect(isProtectedId('nb-red')).toBe(true);
  });

  it('角色置顶优先于阶段默认，但家庭/个人排序可再覆盖', function () {
    const mom: UiDoc = {
      family: { overrides: {}, updatedAt: '' },
      users: { u1: { role: 'mom', overrides: {}, updatedAt: 't1' } },
    };
    const order = homeOrderOf('infant', mom, 'u1');
    expect(order.slice(0, 3)).toEqual(['birth', 'birth-checkup', 'meal']);
    // 一家人在「分娩与产褥」组里把 42 天复查挪到分娩之前：只在这两个入口之间换位，仍压过妈妈模板的置顶
    const withFamily: UiDoc = {
      family: { overrides: { 'birth-checkup': { order: 0 }, birth: { order: 10 } }, updatedAt: 't2', by: 'owner' },
      users: { u1: { role: 'mom', overrides: {}, updatedAt: 't1' } },
    };
    expect(homeOrderOf('infant', withFamily, 'u1').slice(0, 3)).toEqual(['birth-checkup', 'birth', 'meal']);
  });

  it('侧栏里挪动单个首页入口，只在该组占的首页槽位内换位，不会跳到首页最前', function () {
    // 通用角色、孕期：默认 ['birth','birth-checkup','birth-nanny','meal','pick','name','nb','growth','coop','story']
    // 把 story 与 story-all 换位（story 的 order 从 0 变 10，同组 4 个都写了 0/10/20/30）
    const one: UiDoc = {
      family: { overrides: {}, updatedAt: '' },
      users: {
        u1: {
          role: 'general',
          overrides: {
            story: { order: 10 },
            'story-all': { order: 0 },
            'story-mine': { order: 20 },
            'story-picture': { order: 30 },
          },
          updatedAt: 't',
        },
      },
    };
    const home = homeOrderOf('pregnancy', one, 'u1');
    expect(home[home.length - 1]).toBe('story');
    expect(home).toEqual(['birth', 'birth-checkup', 'birth-nanny', 'meal', 'pick', 'name', 'nb', 'growth', 'coop', 'story']);
    // 分娩组里把 42 天复查挪到分娩前面：这两个入口换位
    const two: UiDoc = {
      family: { overrides: {}, updatedAt: '' },
      users: {
        u1: {
          role: 'general',
          overrides: {
            'birth-log': { order: 0 },
            'birth-checkup': { order: 10 },
            birth: { order: 20 },
            'birth-nanny': { order: 30 },
            'birth-signals': { order: 40 },
          },
          updatedAt: 't',
        },
      },
    };
    const h2 = homeOrderOf('pregnancy', two, 'u1');
    expect(h2.slice(0, 3)).toEqual(['birth-checkup', 'birth', 'birth-nanny']);
  });
});

describe('layout 三层优先级', function () {
  it('个人 > 家庭 > 角色模板', function () {
    const ui: UiDoc = {
      family: { overrides: { nb: { visible: false }, meal: { visible: false } }, updatedAt: 't2' },
      users: {
        u1: {
          role: 'general',
          overrides: { nb: { visible: true } },
          updatedAt: 't3',
        },
      },
    };
    const v = resolveView({ stage: 'postpartum', ui: ui, username: 'u1' });
    expect(v.show('nb')).toBe(true);
    expect(v.show('meal')).toBe(false);
  });

  it('家庭隐藏可被角色模板的可见性兜住（家庭显式 visible=true 优先于模板）', function () {
    const ui: UiDoc = {
      family: { overrides: { birth: { visible: true } }, updatedAt: 't2' },
      users: { u1: { role: 'nanny', overrides: {}, updatedAt: 't1' } },
    };
    const v = resolveView({ stage: 'postpartum', ui: ui, username: 'u1' });
    expect(v.show('birth')).toBe(true);
    expect(v.show('meal')).toBe(false);
  });

  it('非法/未知/受保护的覆盖被 cleanUi 丢弃', function () {
    const cleaned = cleanUi({
      family: { overrides: { 'not-a-module': { visible: false }, 'nb-red': { visible: false }, nb: { visible: false, order: 99999 } }, updatedAt: 't' },
      users: { u1: { role: 'hacker', overrides: { nb: { visible: 'no' } }, updatedAt: 't' } },
    });
    expect(cleaned.family.overrides['not-a-module']).toBeUndefined();
    expect(cleaned.family.overrides['nb-red']).toBeUndefined();
    expect(cleaned.family.overrides.nb).toEqual({ visible: false, order: 9999 });
    expect(cleaned.users.u1.role).toBe('general');
    expect(cleaned.users.u1.overrides.nb).toBeUndefined();
  });

  it('隐藏只影响入口列表，arrange 传 includeHidden 可全部列出', function () {
    const ui: UiDoc = {
      family: { overrides: {}, updatedAt: '' },
      users: { u1: { role: 'nanny', overrides: {}, updatedAt: 't' } },
    };
    const v = resolveView({ stage: 'postpartum', ui: ui, username: 'u1' });
    const shown = v.arrange(HOME_ITEMS);
    const all = v.arrange(HOME_ITEMS, true);
    expect(all.length).toBe(HOME_BASE_ORDER.length);
    expect(shown.length).toBeLessThan(all.length);
    expect(shown.map(function (x) { return x.key; }).indexOf('birth')).toBe(-1);
    expect(all.map(function (x) { return x.key; }).indexOf('birth')).toBeGreaterThanOrEqual(0);
  });
});

describe('layout 大分类（分组）顺序', function () {
  const ORDER: LayoutGroup[] = ['birth', 'nb', 'meal', 'growth', 'pick', 'story', 'name', 'coop', 'extra'];

  it('默认：工作台固定最前，其余 9 组按目录顺序', function () {
    const v = resolveView({ stage: 'pregnancy', ui: emptyUi() });
    expect(v.groupOrder).toEqual(['work'].concat(ORDER));
  });

  it('个人组序生效，非法项/工作台/重复项被清洗，缺失的补回末尾', function () {
    const cleaned = cleanUi({
      family: { overrides: {}, updatedAt: '' },
      users: {
        u1: {
          role: 'general',
          overrides: {},
          groups: ['nb', 'work', 'nb', 'bogus', 12, 'meal'],
          updatedAt: 't',
        },
      },
    });
    const expectGroups = ['nb', 'meal', 'birth', 'growth', 'pick', 'story', 'name', 'coop', 'extra'];
    expect(cleaned.users.u1.groups).toEqual(expectGroups);
    const v = resolveView({
      stage: 'pregnancy',
      ui: {
        family: { overrides: {}, updatedAt: '' },
        users: { u1: { role: 'general', overrides: {}, groups: ['nb', 'work', 'nb', 'bogus', 12, 'meal'], updatedAt: 't' } },
      },
      username: 'u1',
    });
    expect(v.groupOrder).toEqual(['work'].concat(expectGroups));
    expect(v.groupOrder.length).toBe(10);
  });

  it('优先级：个人 > 家庭 > 默认；个人显式改回默认也能压住家庭自定义', function () {
    const famGroups: LayoutGroup[] = ['extra', 'story', 'nb', 'birth', 'meal', 'growth', 'pick', 'name', 'coop'];
    const famOnly: UiDoc = {
      family: { overrides: {}, groups: famGroups, updatedAt: 't2' },
      users: { u1: { role: 'general', overrides: {}, updatedAt: 't1' } },
    };
    expect(resolveView({ stage: 'infant', ui: famOnly, username: 'u1' }).groupOrder).toEqual(['work'].concat(famGroups));
    const both: UiDoc = {
      family: famOnly.family,
      users: { u1: { role: 'general', overrides: {}, groups: ORDER, updatedAt: 't3' } },
    };
    expect(resolveView({ stage: 'infant', ui: both, username: 'u1' }).groupOrder).toEqual(['work'].concat(ORDER));
  });

  it('hasUi / mergeUi 识别并保留只有分组顺序的覆盖（各自按 updatedAt 取新）', function () {
    const g: LayoutGroup[] = ['story', 'birth', 'nb', 'meal', 'growth', 'pick', 'name', 'coop', 'extra'];
    const newer: UiDoc = {
      family: { overrides: {}, updatedAt: '' },
      users: { u1: { role: 'general', overrides: {}, groups: g, updatedAt: '2026-12-17T05:00:00.000Z' } },
    };
    expect(hasUi(newer)).toBe(true);
    const m = mergeUi(emptyUi(), newer);
    expect(m.users.u1.groups).toEqual(g);
    const older: UiDoc = {
      family: { overrides: {}, updatedAt: '' },
      users: { u1: { role: 'general', overrides: {}, groups: ORDER, updatedAt: '2026-12-17T04:00:00.000Z' } },
    };
    expect(mergeUi(older, newer).users.u1.groups).toEqual(g);
    const famOnly: UiDoc = {
      family: { overrides: {}, groups: g, updatedAt: '2026-12-17T05:00:00.000Z' },
      users: {},
    };
    expect(hasUi(famOnly)).toBe(true);
    expect(mergeUi(emptyUi(), famOnly).family.groups).toEqual(g);
  });

  it('分组顺序不影响组内入口顺序（组内换位仍按原语义）', function () {
    const base = resolveView({ stage: 'pregnancy', ui: emptyUi() });
    const moved = resolveView({
      stage: 'pregnancy',
      ui: {
        family: { overrides: {}, updatedAt: '' },
        users: {
          u1: {
            role: 'general',
            overrides: {},
            groups: ['extra', 'story', 'name', 'coop', 'pick', 'growth', 'meal', 'nb', 'birth'],
            updatedAt: 't',
          },
        },
      },
      username: 'u1',
    });
    expect(moved.order).toEqual(base.order);
    expect(moved.homeOrder).toEqual(base.homeOrder);
    expect(moved.groupOrder[0]).toBe('work');
    expect(moved.groupOrder[1]).toBe('extra');
  });

  it('groupsCustom：只有显式调过组序（个人或家庭）才让首页跟随大分类；arrangeByGroup 同组保持阶段序', function () {
    const HOME_KEYS = ['birth', 'birth-checkup', 'birth-nanny', 'meal', 'pick', 'name', 'nb', 'growth', 'coop', 'story'];
    const items = HOME_KEYS.map(function (k) {
      return { key: k };
    });
    const def = resolveView({ stage: 'pregnancy', ui: emptyUi() });
    expect(def.groupsCustom).toBe(false);
    expect(def.arrangeHome(items).map(function (x) { return x.key; })).toEqual(HOME_KEYS);
    expect(arrangeByGroup(def.arrangeHome(items), def.groupOrder).length).toBe(10);

    const fam = resolveView({
      stage: 'pregnancy',
      ui: { family: { overrides: {}, groups: ['nb', 'birth', 'extra', 'meal', 'growth', 'pick', 'story', 'name', 'coop'], updatedAt: 't' }, users: {} },
      username: 'u1',
    });
    expect(fam.groupsCustom).toBe(true);
    expect(arrangeByGroup(fam.arrangeHome(items), fam.groupOrder).map(function (x) { return x.key; })).toEqual([
      'nb',
      'birth',
      'birth-checkup',
      'birth-nanny',
      'meal',
      'growth',
      'pick',
      'story',
      'name',
      'coop',
    ]);
  });
});

describe('layout 合并与迁移', function () {
  it('家庭范围与每个用户范围各自按 updatedAt 取新', function () {
    const local: UiDoc = {
      family: { overrides: { nb: { visible: false } }, updatedAt: '2026-12-17T01:00:00.000Z' },
      users: {
        mama: { role: 'mom', overrides: {}, updatedAt: '2026-12-17T02:00:00.000Z' },
        papa: { role: 'partner', overrides: {}, updatedAt: '2026-12-17T01:00:00.000Z' },
      },
    };
    const remote: UiDoc = {
      family: { overrides: { meal: { visible: false } }, updatedAt: '2026-12-17T03:00:00.000Z' },
      users: {
        mama: { role: 'general', overrides: {}, updatedAt: '2026-12-17T01:30:00.000Z' },
        papa: { role: 'grandparent', overrides: {}, updatedAt: '2026-12-17T04:00:00.000Z' },
        helper: { role: 'nanny', overrides: {}, updatedAt: '2026-12-17T04:00:00.000Z' },
      },
    };
    const m = mergeUi(local, remote);
    expect(m.family.overrides.meal).toEqual({ visible: false });
    expect(m.users.mama.role).toBe('mom');
    expect(m.users.papa.role).toBe('grandparent');
    expect(m.users.helper.role).toBe('nanny');
  });

  it('未登录的本机偏好在登录后接到用户名下', function () {
    const ui: UiDoc = {
      family: { overrides: {}, updatedAt: '' },
      users: { _local: { role: 'partner', overrides: { pick: { visible: false } }, updatedAt: 't' } },
    };
    const r = adoptLocalUi(ui, 'papa');
    expect(r.changed).toBe(true);
    expect(r.ui.users.papa.role).toBe('partner');
    expect(r.ui.users.papa.overrides.pick).toEqual({ visible: false });
    expect(r.ui.users._local).toBeUndefined();
    expect(adoptLocalUi(r.ui, 'papa').changed).toBe(false);
  });

  it('hasUi / uiStamp 能识别空文档与最新时间', function () {
    expect(hasUi(emptyUi())).toBe(false);
    expect(uiStamp(emptyUi())).toBe('');
    const ui: UiDoc = {
      family: { overrides: { nb: { visible: false } }, updatedAt: '2026-12-17T01:00:00.000Z' },
      users: { u: { role: 'general', overrides: {}, updatedAt: '2026-12-17T05:00:00.000Z' } },
    };
    expect(hasUi(ui)).toBe(true);
    expect(uiStamp(ui)).toBe('2026-12-17T05:00:00.000Z');
  });
});

describe('stageFor 阶段判定', function () {
  const base: Profile = { lmp: '2026-03-01', eddSource: 'lmp', eddHistory: [], deviceName: 'd' };

  it('孕期档案是 pregnancy', function () {
    expect(stageFor(base, '2026-08-10', '2026-08-10', null)).toBe('pregnancy');
  });

  it('产褥期按出生日算 postpartum', function () {
    const p: Profile = { ...base, nbBirth: { bornAt: '2026-12-01', birthWeightG: 3200, deliveryMode: 'vaginal' } };
    expect(stageFor(p, '2026-12-10', '2026-12-10', null)).toBe('postpartum');
  });

  it('42 天后是 infant，多宝取当前宝宝出生日', function () {
    const p: Profile = {
      ...base,
      babies: [
        { id: 'a', name: '大宝', birth: { bornAt: '2026-12-01', birthWeightG: 3200, deliveryMode: 'vaginal' } },
        { id: 'b', name: '二宝', birth: { bornAt: '2026-09-01', birthWeightG: 3000, deliveryMode: 'vaginal' } },
      ],
      activeBabyId: 'b',
    };
    expect(stageFor(p, '2026-12-10', '2026-12-10', null)).toBe('infant');
  });
});
