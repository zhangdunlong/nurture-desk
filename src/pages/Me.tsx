import { useEffect, useRef, useState } from 'react';
import {
  activeBabyOf,
  brandFor,
  exportBackup,
  importBackup,
  setActiveBaby,
  switchLane,
  syncNow,
  themeFor,
  useApp,
  wipeAll,
} from '../data/store';
import { lanes, laneNow, isMobileShell, mobileServer } from '../data/api';
import { syncPhotos } from '../data/photos';
import {
  cloudDownLine,
  cloudStatus,
  runCloudImport,
  runCloudSync,
} from '../data/archive';
import type { CloudStatus } from '../data/archive';
import { Disclaimer, SectionHead, Sheet } from '../ui/components';
import { LayoutSheet } from '../ui/layout-sheet';
import { ThemeSheet } from '../ui/theme-sheet';
import { BrandSheet } from '../ui/brand-sheet';
import { brandSummary } from '../lib/brand/core';
import { themeSummary } from '../lib/theme/core';
import { useLayout } from '../ui/layout-hook';
import { useVoiceSettings } from '../ui/voice-store';
import { voiceSummary } from '../lib/story/speech';
import { LAYOUT_MODULES, ROLE_TEMPLATES } from '../lib/layout/core';
import { BabySheet, NameSheet, PasswordSheet, ProfileSheet } from '../ui/edit-sheets';
import { roleLabel } from '../data/auth';
import { PreviewCard } from '../ui/preview';
import { TrashSheet } from './Trash';
import { MobileServerSheet } from '../ui/mobile-server-sheet';
import { useAppUpdate } from '../ui/app-update';
import { APP_VERSION, appShell, checkForUpdate, openUpdateSheet } from '../data/app-update';
import type { AppShell, UpdateState } from '../data/app-update';
import { TRASH_HIDDEN_TYPES } from '../lib/trash';
import { Icon } from '../ui/icons';
import { fmtDot } from '../lib/date';
import { REPO_URL, repoShort } from '../lib/repo';
import { dayAge } from '../lib/nb/core';
import { gestationOf } from '../lib/derive';
import type { BabyInfo } from '../data/db';

/** 「应用更新」那一行的副标题：把状态压成一句话 */
function updateLine(u: UpdateState, shell: AppShell): string {
  if (u.status === 'checking') return '正在检查新版本…';
  if (u.status === 'available' && u.info) {
    return '发现新版本 v' + u.info.latest + '（当前 v' + APP_VERSION + '），点这里查看并更新';
  }
  if (u.status === 'latest') return '已是最新版本 v' + APP_VERSION + '，点这里再查一次';
  if (u.status === 'error') return (u.error || '检查失败') + '，点这里重试';
  if (u.status === 'unsupported') return u.error || '当前打包未内置更新地址';
  return shell === 'android' || shell === 'desktop'
    ? '启动和回到前台时自动检查，点这里手动检查'
    : '';
}

/** 出生时间的显示口径：日龄按出生那天算，跟新生儿页一致 */
function bornLine(at: string, today: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(at)) return '出生时间还没填';
  return '出生 ' + fmtDot(at.slice(0, 10)) + ' · 第 ' + dayAge(at, today) + ' 天';
}

export function Me({ go }: { go?: (p: string) => void }) {
  const s = useApp();
  const nav = go || function (p: string) { window.location.hash = p; };
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const [wipe, setWipe] = useState(false);
  const [trash, setTrash] = useState(false);
  /** 三个编辑弹层：只在打开时挂载，关掉再开自动取最新值 */
  const [editProfile, setEditProfile] = useState(false);
  const [editName, setEditName] = useState(false);
  const [editPw, setEditPw] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [serverOpen, setServerOpen] = useState(false);
  const mobile = isMobileShell();
  const upd = useAppUpdate();
  const updShell = appShell();
  const layout = useLayout();
  const voice = useVoiceSettings();
  const hiddenByLayout = LAYOUT_MODULES.filter(function (m) {
    return !m.locked && !m.protected && !layout.show(m.id);
  }).length;
  /** 宝宝档案：baby 为空 = 新建，有值 = 改这个宝宝 */
  const [babyOpen, setBabyOpen] = useState(false);
  const [editBaby, setEditBaby] = useState<BabyInfo | null>(null);
  const g = gestationOf(s.profile, s.today);
  /* 条数要和回收站里能看到的行数一致：故事收藏这类标记不进列表，也不该被数进来 */
  const trashCount = s.trash.filter(function (e) {
    return TRASH_HIDDEN_TYPES.indexOf(e.type) < 0;
  }).length;

  const babies = s.profile.babies || [];
  const activeBaby = activeBabyOf(s.profile);
  const activeId = activeBaby ? activeBaby.id : '';
  const multi = babies.length > 1;
  /* 单宝宝（绝大多数家庭）没有 babies 数组，出生信息还在 profile.nbBirth 上 */
  const soloAt = s.profile.nbBirth ? s.profile.nbBirth.bornAt : s.profile.birth ? s.profile.birth.at : '';
  /* 孕期没有宝宝可登记，这一块整段不出现——怀孕 20 周看到「宝宝档案」只会以为是别人的数据 */
  const hasBaby = Boolean(babies.length || soloAt);

  function openBaby(b: BabyInfo | null) {
    setEditBaby(b);
    setBabyOpen(true);
  }

  function doExport() {
    const text = exportBackup();
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nurture-backup-' + s.today.replace(/-/g, '') + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    setMsg('备份已导出：' + a.download);
  }

  /* 云盘那条路只剩服务端 cloudbridge 一套（自动归档 + 自动上下行）。
     原先这里还有一个「存到云盘」按钮，走的是浏览器生成 JSON、
     弹系统分享面板、让用户自己选云盘手动存——和自动通道重复，
     而且换台设备就失效。既然要做成「登录后自动同步」，这条老路径删掉。 */
  const nowMs = Date.now();

  /**
   * 下行通道的状态：云盘 → 本地库那一头，inbox 里有没有等着合进来的备份。
   *
   * 只在服务端活着时问一次（进「我的」页才问，不是全站轮询）。
   * 问不到就整行不出现 —— 403 说明不是服务器主人，没登录说明没这功能，
   * 两种都不该在界面上留一个点了没反应的入口。
   */
  const [cloud, setCloud] = useState<CloudStatus | null>(null);
  const [importing, setImporting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  useEffect(function () {
    if (!s.serverAvailable) return;
    let alive = true;
    cloudStatus().then(function (st) {
      if (alive) setCloud(st);
    });
    return function () {
      alive = false;
    };
  }, [s.serverAvailable]);

  /**
   * 立刻跟云盘对一次（传上去 + 取下来）。平时服务端每 6 小时自己跑一轮，
   * 这个按钮是「刚记完、想现在就落进云盘」用的。上传是子进程干的，几十秒，
   * 所以给转圈而不是秒回。
   */
  /* 统一同步：本机 → 服务器 → 云盘，一个按钮走完。
     以前拆成「立即同步」（只到服务器）和「立即与云盘同步」（再到云盘）两个，
     用户得先知道中间还隔着服务器这一层，才明白该点哪个——而这本来是同一件事。 */
  async function doSyncAll() {
    setSyncing(true);
    setMsg('');
    try {
      const p = await syncPhotos(true); // 照片：本机补传 + 拉回清单
      await syncNow(); // 记录：本机 ⇄ 服务器
      const r = await runCloudSync(); // 服务器 ⇄ 云盘
      const extra = p.pushed || p.pulled ? '（照片传了 ' + p.pushed + ' 张、取回 ' + p.pulled + ' 张）' : '';
      if (!r) {
        setMsg('这台设备已经同步好了' + extra + '；云盘那段等网络恢复后会自己补上。');
        return;
      }
      if (!r.ok) {
        setMsg(
          r.needLogin
            ? '云盘还没授权。服务端扫一次码之后，这里就不用再管了。'
            : '云盘暂时没对齐：' + (r.error || '稍后会自动重试'),
        );
        return;
      }
      setMsg('同步完成' + extra);
      setCloud(await cloudStatus());
    } catch (err) {
      setMsg('同步没完成：' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSyncing(false);
    }
  }

  async function doCloudImport() {    const waiting = cloud ? cloud.down.waiting.length : 0;
    if (!waiting) {
      setMsg('现在没有等着恢复的备份。先在联通云盘里把备份文件「下载」到本机，两分钟内会自动收进来。');
      return;
    }
    setImporting(true);
    try {
      const r = await runCloudImport();
      if (!r) {
        setMsg('没连上数据服务，等网络好了再点一次。');
        return;
      }
      if (!r.ok) {
        setMsg('没合进来：' + (r.error || '服务端没给出原因'));
        return;
      }
      /* 合完必须把服务端的新状态拉回浏览器：不一致的话，这次合进来的
         记录要等下一次刷新才看得见，人会以为没生效。 */
      await syncNow();
      setMsg(
        '已合并 ' + (r.target || '备份') + '：新增 ' + r.added + ' 条，更新 ' + r.updated +
          ' 条，跳过 ' + r.skipped + ' 条（本地已有更新的版本）'
      );
      setCloud(await cloudStatus());
    } catch (err) {
      setMsg('合并失败：' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setImporting(false);
    }
  }

  /* 网页与数据分开部署时才有「线路」这回事；同源部署返回空数组，
     下面那一段整块不出现，老部署的界面一个像素都没变。 */
  const laneList = lanes();
  const lane = laneNow();

  /* 「同步」在用户眼里只有一件事：我在本机记的东西进云端了没有。
     服务端到云盘那一段是实现细节，不该让他判断，所以状态也合成一句。 */
  const busy = syncing || s.syncing;
  const syncLine = (function () {
    if (busy) return { title: '正在同步…', sub: '本机和云端正在对齐', text: '进行中', badge: 'warn' };
    if (s.linkDown) return { title: '暂时连不上', sub: '本机记录已保存，联网后会自动补上', text: '待补传', badge: 'warn' };
    if (s.storage === 'memory') return { title: '本机存储不可用', sub: '浏览器禁用了本地存储，刷新后数据会丢', text: '受限', badge: 'danger' };
    if (s.storage === 'synced') {
      return { title: '已同步', sub: s.lastSync ? '最近同步 ' + s.lastSync : '数据已存到云端', text: '正常', badge: 'ok' };
    }
    return { title: '仅本机', sub: '登录后会自动同步到云端', text: '未连接', badge: 'warn' };
  })();

  function doImport(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async function () {
      try {
        const r = await importBackup(String(reader.result));
        setMsg('导入完成：新增 ' + r.added + ' / 更新 ' + r.updated + ' / 跳过 ' + r.skipped);
      } catch (err) {
        setMsg('导入失败：' + (err instanceof Error ? err.message : String(err)));
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  return (
    <div className="page page--me">
      <div className="topbar">
        <div>
          <h1 className="topbar__title">我的</h1>
        </div>
      </div>

      <div className="card">
        <div className="hstack">
          <span className="row__icon">
            <Icon name="user" size={20} />
          </span>
          <div className="grow">
            <div className="row__title">孕期档案</div>
            <div className="row__sub">
              末次月经 {fmtDot(s.profile.lmp)} · 预产期 {fmtDot(g.edd)} · {g.weeks} 周 {g.dayInWeek} 天 · {g.monthLabel}
            </div>
          </div>
          <button className="btn btn--sm" type="button" data-edit-profile="1" onClick={() => setEditProfile(true)}>
            <Icon name="edit" size={15} /> 修改
          </button>
        </div>
        <div className="note mt3">
          <Icon name="info" />
          <span>推算依据：EDD = LMP + 280 天；早孕 B 超口径优先。预产期估算需以末次月经与早孕 B 超核对为准。</span>
        </div>
        <div className="note mt2">
          <Icon name="info" />
          <span>
            孕月口径：按 4 周 = 1 个孕月换算（40 周 = 10 个月），{g.monthLabel}即已孕 {g.monthsFilled} 个整月后的下一个月；
            与自然日历月（本月约 {g.calendarMonths} 个月）可能相差近 1 个月，产检沟通请以「周 + 天」为准。
          </span>
        </div>
      </div>

      {hasBaby ? (
        <div className="section" data-babies="1">
          <SectionHead
            title="宝宝档案"
            sub={multi ? babies.length + ' 个宝宝 · 记录各算各的' : '双胎 / 二胎，在这里加第二个'}
          />
          {/* 区块头不再放「加一个」：卡片底下就有一行「再加一个宝宝」，
              同一屏里两个入口指向同一个弹层，只会让人多想一下点哪个。 */}
          <div className="card card--flush">
            {multi ? (
              babies.map(function (b) {
                const on = b.id === activeId;
                const at = b.birth ? b.birth.bornAt : b.bornAt || '';
                return (
                  <div className="row" key={b.id} data-baby-row={b.id}>
                    <span className="row__icon">
                      <Icon name="baby" size={18} />
                    </span>
                    <span className="row__body">
                      <span className="row__title">
                        {b.name}
                        {on ? <span className="badge badge--ok">正在记录</span> : null}
                      </span>
                      <span className="row__sub">{bornLine(at, s.today)}</span>
                    </span>
                    {on ? (
                      <button className="sec-action" type="button" data-baby-act="edit" onClick={() => openBaby(b)}>
                        编辑
                      </button>
                    ) : (
                      <button className="sec-action" type="button" data-baby-act="switch" onClick={() => void setActiveBaby(b.id)}>
                        切换
                      </button>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="row" data-baby-row="solo">
                <span className="row__icon">
                  <Icon name="baby" size={18} />
                </span>
                <span className="row__body">
                  {/* 删档删回一个时，家里起的名字要留着——不然刚叫了几天「妹妹」，
                      删掉另一个之后忽然变回「宝宝」，像是名字也被删了 */}
                  <span className="row__title">{babies.length === 1 ? babies[0].name : '宝宝'}</span>
                  <span className="row__sub">{bornLine(soloAt, s.today)}</span>
                </span>
                <span className="row__trail">
                  <span className="badge badge--ok">正在记录</span>
                </span>
              </div>
            )}
            <button className="row" type="button" data-add-baby="1" onClick={() => openBaby(null)}>
              <span className="row__icon">
                <Icon name="plus" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">再加一个宝宝</span>
                <span className="row__sub">双胎的另一个，或者老二；记录分开算</span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          </div>
          {multi ? (
            <div className="note mt2">
              <Icon name="info" />
              <span>
                点「切换」换当前记录对象：换完之后新记的喂养、睡眠、尿便都算在选中的这个宝宝名下，另一边的记录不会跟着搬。
              </span>
            </div>
          ) : (
            <div className="note mt2">
              <Icon name="info" />
              <span>只有一个宝宝时不用切换。加了第二个之后，两个孩子的记录会分开统计，互不干扰。</span>
            </div>
          )}
        </div>
      ) : null}

      <div className="section" data-layout-section="1">
        <SectionHead
          title="工作台与界面"
          sub={s.user && s.user.role === 'owner' ? '角色模板 · 入口显隐与排序 · 可设家庭布局' : '角色模板 · 入口显隐与排序'}
        />
        <div className="card card--flush">
          <button className="row" type="button" data-layout-open="1" onClick={() => setLayoutOpen(true)}>
            <span className="row__icon">
              <Icon name="edit" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">界面与入口</span>
              <span className="row__sub">
                当前模板：{ROLE_TEMPLATES[layout.role].label}
                {hiddenByLayout ? ' · 已隐藏 ' + hiddenByLayout + ' 项' : ' · 全部入口可见'}
                {' · 底栏 ' + layout.nav.length + ' 格'}
              </span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
          <button className="row row--sep" type="button" data-theme-open="1" onClick={() => setThemeOpen(true)}>
            <span className="row__icon">
              <Icon name="palette" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">主题与背景</span>
              <span className="row__sub" data-theme-summary="1">
                {themeSummary(themeFor(s))}
              </span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
          <button className="row row--sep" type="button" data-brand-open="1" onClick={() => setBrandOpen(true)}>
            <span className="row__icon">
              <Icon name="image" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">名称与图标</span>
              <span className="row__sub" data-brand-summary="1">
                {brandSummary(brandFor(s))}
              </span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
        </div>
      </div>

      <div className="section">
        <SectionHead title="关于这个产品" sub="想推荐给朋友，把这一页发过去" />
        <div className="card card--flush">
          <button className="row" type="button" onClick={() => nav('/tour')} data-me-tour="1">
            <span className="row__icon">
              <Icon name="book" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">功能介绍</span>
              <span className="row__sub">六个阶段能做什么、三条边界；没注册也能看</span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
          {/* 开源地址：放在「关于这个产品」里，是这个位置上唯一会被真正找的地方。
              地址来自构建期注入（见 lib/repo.ts），没配就不渲染 —— 指到 404 更糟。 */}
          {REPO_URL ? (
            <a className="row" href={REPO_URL} target="_blank" rel="noreferrer noopener" data-me-repo="1">
              <span className="row__icon">
                <Icon name="code" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">开源代码</span>
                {/* 只留地址本身：加上「· MIT 协议，可自行部署」在 390px 上会被截成
                    半句（.row__sub 是单行省略），而这一行最该看清楚的就是地址。
                    协议与「可以自己部署一份」写在功能介绍页底部，那里是段落，放得下。 */}
                <span className="row__sub">{repoShort(REPO_URL)}</span>
              </span>
              <span className="row__trail">
                <Icon name="external" size={16} />
              </span>
            </a>
          ) : null}
        </div>
      </div>

      <div className="section">
        <SectionHead title="账号与协作" sub={s.phase === 'local' ? '仅本机使用，未登录' : '两个人共用一份记录'} />
        <div className="card card--flush">
          <button
            className="row"
            type="button"
            onClick={() => {
              nav(s.user ? '/coop' : '/login');
            }}
          >
            <span className="row__icon">
              <Icon name="users" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">
                {s.user ? s.user.displayName : '登录 / 创建账号'}
                {s.user ? <span className="coop__at">@{s.user.username}</span> : null}
              </span>
              <span className="row__sub">
                {s.user
                  ? roleLabel(s.user.role) + ' · ' + (s.household ? s.household.name : '宝宝的家') + ' · 邀请码与成员'
                  : '登录后与另一半共用同一份孕期与育儿记录'}
              </span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
          {/* 手机壳才有的入口：改连自建服务端（网页版的地址随页面一起部署，不需要这项） */}
          {mobile ? (
            <button
              className="row row--sep"
              type="button"
              data-mobile-server-open="1"
              onClick={() => setServerOpen(true)}
            >
              <span className="row__icon">
                <Icon name="cloud" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">服务器设置</span>
                <span className="row__sub">
                  {mobileServer()
                    ? '自定义：' + mobileServer()
                    : lanes().length
                      ? '内置线路：' + lanes().map(function (l) { return l.label; }).join(' / ')
                      : '未连接服务器（仅本机使用）'}
                </span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {s.user ? (
        <div className="section">
          <SectionHead title="账号资料" sub="改称呼、改密码；登录名不可改" />
          <div className="card card--flush">
            <button className="row" type="button" data-edit-name="1" onClick={() => setEditName(true)}>
              <span className="row__icon">
                <Icon name="edit" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">称呼</span>
                <span className="row__sub">{s.user.displayName} · 显示在欢迎语和每条记录的署名上</span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
            <div className="row">
              <span className="row__icon">
                <Icon name="user" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">登录名</span>
                <span className="row__sub">@{s.user.username} · 记录按它归档，不可修改</span>
              </span>
            </div>
            <button className="row" type="button" data-edit-pw="1" onClick={() => setEditPw(true)}>
              <span className="row__icon">
                <Icon name="lock" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">密码</span>
                <span className="row__sub">改完别的设备会被登出，这台保留</span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          </div>
        </div>
      ) : null}

      <div className="section">
        <SectionHead title="数据备份" sub="导出一份文件，随时可以还原" />
        <div className="card card--flush">
          <button className="row" type="button" onClick={doExport}>
            <span className="row__icon">
              <Icon name="download" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">导出到本机</span>
              <span className="row__sub">JSON · 含档案与全部 {s.events.length} 条事件</span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
          <button className="row" type="button" onClick={() => fileRef.current && fileRef.current.click()}>
            <span className="row__icon">
              <Icon name="file" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">导入备份</span>
              <span className="row__sub">已有的不会重复，冲突会提示</span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              doImport(e.target.files ? e.target.files[0] : undefined);
              e.target.value = '';
            }}
          />
          <button className="row" type="button" data-trash-open="1" onClick={() => setTrash(true)}>
            <span className="row__icon">
              <Icon name="trash" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">回收站</span>
              <span className="row__sub">
                {trashCount ? '撤销掉的 ' + trashCount + ' 条里，30 天内的可以恢复' : '撤销掉的记录会留在这里 30 天'}
              </span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
        </div>
        {msg ? (
          <div className="note mt2">
            <Icon name="check" />
            <span>{msg}</span>
          </div>
        ) : null}
      </div>

      {/* 数据同步：一个入口管到底。
          以前这里是两块——「云盘通道」（登录状态/上次上传/上次下载/待处理，
          四行技术细节 + 一个按钮）和「同步状态」（又一个「立即同步」）。
          用户得先看懂「归档」和「同步」的区别才知道该点哪个，而这本来就是
          同一件事：本机 → 服务器 → 云盘。现在合成一块，平时只报一行状态；
          云盘没授权这类需要人动手的事，才在下面单独提一句。 */}
      <div className="section">
        <SectionHead title="数据同步" />

        <div className="card">
          <div className="hstack">
            <span className="row__icon">
              <Icon name="cloud" size={18} />
            </span>
            <div className="grow">
              <div className="row__title">{syncLine.title}</div>
              <div className="row__sub">{syncLine.sub}</div>
            </div>
            <span className={'badge badge--' + syncLine.badge}>{syncLine.text}</span>
          </div>
          <button
            className="btn btn--block mt3"
            type="button"
            data-sync-all="1"
            disabled={busy}
            onClick={() => void doSyncAll()}
          >
            <Icon name="cloud" size={17} /> {busy ? '正在同步…' : '立即同步'}
          </button>
          {/* 云盘授权是唯一需要人动手的事，且只发生一次。
              其余失败都自己会重试，不该让用户做判断。 */}
          {cloud && !cloud.cloud.loggedIn ? (
            <div className="note mt3">
              <Icon name="cloud" size={16} />
              <span>
                云盘还没授权。服务端扫一次码之后，这里就不用再管了。
              </span>
            </div>
          ) : null}
          {/* 两条线路都连不上，和「本来就没有云端」是两件事。
              前者必须说清「云端那份还在」，否则人会以为记录丢了，
              在这边又重记一遍。 */}
          {s.linkDown ? (
            <div className="note note--danger mt3">
              <Icon name="alert" />
              <span>
                这次没连上数据服务（两条线路都不通）。云端那份记录还在，恢复网络后点「立即同步」就会合并回来；这期间在本机记的也不会丢。
              </span>
            </div>
          ) : null}
          {/* 排障和救急的入口都收在这个折叠里：日常不需要看，
              真出问题（线路判断错了、误删了想从旧备份捞回来）才展开。 */}
          {laneList.length || cloud ? (
            <details className="mt3" data-more="1">
              <summary className="row__sub">更多</summary>
              {laneList.length ? (
                <div className="mt2" data-lanes="1">
                  <div className="row__sub">
                    数据线路：{lane ? lane.label : '自动'}
                    {lane && lane.kind === 'direct'
                      ? ' · 最快'
                      : lane && lane.kind === 'tunnel'
                        ? ' · 任何网络都能连，但慢'
                        : ''}
                  </div>
                  <div className="hstack mt2">
                    {laneList.map(function (l) {
                      const on = Boolean(lane && lane.base === l.base);
                      return (
                        <button
                          key={l.base}
                          className={'btn btn--sm' + (on ? ' btn--primary' : '')}
                          type="button"
                          data-lane={l.base}
                          onClick={() => switchLane(l.base)}
                        >
                          {l.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {cloud ? (
                <button
                  className="row mt2"
                  type="button"
                  data-cloud-import="1"
                  disabled={importing}
                  onClick={doCloudImport}
                >
                  <span className="row__icon">
                    <Icon name="cloudDown" size={18} />
                  </span>
                  <span className="row__body">
                    <span className="row__title">{importing ? '正在合并…' : '从旧备份恢复'}</span>
                    <span className="row__sub">{cloudDownLine(cloud, nowMs)}</span>
                  </span>
                  <span className="row__trail">
                    {cloud.down.waiting.length ? (
                      <span className="badge badge--warn">{cloud.down.waiting.length}</span>
                    ) : null}
                    <Icon name="chevron" size={16} />
                  </span>
                </button>
              ) : null}
            </details>
          ) : null}
          <div className="note">
            <Icon name="info" />
            <span>两台设备同时记录也不会互相覆盖；断网时先存本机，联网后自动补传。</span>
          </div>
        </div>
      </div>

      <PreviewCard />

      <div className="section">
        <SectionHead title="故事朗读" sub="给故事挑个声音：系统朗读 / 我的音色（本机转换）/ 声音克隆" />
        <div className="card card--flush">
          <button className="row" type="button" data-voice-open="1" onClick={() => nav('/story/voice')}>
            <span className="row__icon">
              <Icon name="volume" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">朗读声音</span>
              <span className="row__sub" data-voice-summary="1">
                {voiceSummary(voice)}
              </span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
        </div>
      </div>

      <div className="section">
        <SectionHead title="隐私与存储" />
        <div className="card card--flush">
          <div className="row">
            <span className="row__icon">
              <Icon name="shieldCheck" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">存储模式</span>
              <span className="row__sub">
                {s.storage === 'synced'
                  ? '服务器（主）+ 本机缓存（离线可用）'
                  : s.storage === 'idb'
                    ? '仅本机缓存（连上服务器后自动同步）'
                    : '不可用：浏览器禁用了本地存储，刷新后数据丢失'}
              </span>
            </span>
            <span className="row__trail">
              <span className={'badge badge--' + (s.storage === 'memory' ? 'danger' : 'ok')}>
                {s.storage === 'memory' ? '受限' : '正常'}
              </span>
            </span>
          </div>
          <div className="row">
            <span className="row__icon">
              <Icon name="file" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">设备标识</span>
              <span className="row__sub">{s.profile.deviceName}</span>
            </span>
          </div>
          <button className="row" type="button" onClick={() => setWipe(true)}>
            <span className="row__icon">
              <Icon name="alert" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title" style={{ color: 'var(--danger)' }}>
                清空全部记录
              </span>
              <span className="row__sub">档案（预产期）保留，只删记录；操作不可撤销，请先导出备份</span>
            </span>
          </button>
        </div>
      </div>

      {/* App 壳（Android / 桌面）才有「检查更新」：网页版跟随站点发布，不在这里显示 */}
      {updShell !== 'web' ? (
        <div className="section">
          <SectionHead title="应用更新" sub={'当前版本 v' + APP_VERSION + ' · 自动检查新版本'} />
          <div className="card card--flush">
            <button
              className="row"
              type="button"
              data-app-update-check="1"
              onClick={function () {
                openUpdateSheet();
                checkForUpdate(true).catch(function () {});
              }}
            >
              <span className="row__icon">
                <Icon name="download" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">检查更新</span>
                <span className="row__sub">{updateLine(upd, updShell)}</span>
              </span>
              <span className="row__trail">
                {upd.status === 'available' && upd.info ? (
                  <span className="badge badge--warn">新版本</span>
                ) : null}
                <Icon name="chevron" size={16} />
              </span>
            </button>
          </div>
        </div>
      ) : null}

      <Disclaimer />

      <p className="build-stamp" data-build-stamp="1">
        界面版本 {__BUILD_STAMP__}
      </p>

      {editProfile ? <ProfileSheet onClose={() => setEditProfile(false)} /> : null}
      {editName ? <NameSheet onClose={() => setEditName(false)} /> : null}
      {editPw ? <PasswordSheet onClose={() => setEditPw(false)} /> : null}
      <LayoutSheet open={layoutOpen} onClose={() => setLayoutOpen(false)} />
      <ThemeSheet open={themeOpen} onClose={() => setThemeOpen(false)} />
      <BrandSheet open={brandOpen} onClose={() => setBrandOpen(false)} />
      {babyOpen ? <BabySheet baby={editBaby} onClose={() => setBabyOpen(false)} /> : null}
      {serverOpen ? <MobileServerSheet onClose={() => setServerOpen(false)} /> : null}
      <TrashSheet open={trash} onClose={() => setTrash(false)} />

      <Sheet open={wipe} title="确认清空" onClose={() => setWipe(false)}>
        <div className="stack">
          <div className="note note--danger">
            <Icon name="alert" />
            <span>这会删除本机全部记录且无法撤销。档案（预产期）会保留。请确认已导出备份。</span>
          </div>
          <button
            className="btn btn--danger btn--block"
            type="button"
            onClick={async () => {
              await wipeAll();
              setWipe(false);
              setMsg('已清空全部记录');
            }}
          >
            确认清空
          </button>
          <button className="btn btn--block" type="button" onClick={() => setWipe(false)}>
            取消
          </button>
        </div>
      </Sheet>
    </div>
  );
}
