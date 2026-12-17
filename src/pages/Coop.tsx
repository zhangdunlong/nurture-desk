import { useEffect, useState } from 'react';
import {
  backToLogin,
  brandFor,
  refreshHousehold,
  signOut,
  syncNow,
  useApp,
  useOfflineMode,
} from '../data/store';
import { fetchHousehold, roleLabel, setMemberRole, EVENT_LABEL, rotateInvite, fetchRegCodes, createRegCode, setRegCodeQuota, REG_CODE_MAX_USES, saveHouseholdName, type Household, type RegCode } from '../data/auth';
import { SectionHead, Sheet, Disclaimer } from '../ui/components';
import { toast } from '../ui/toast';
import { Icon } from '../ui/icons';
import { fmtDot } from '../lib/date';
import { buildInviteUrl } from '../lib/invite';
import { resolveBrand } from '../lib/brand/core';
import { copyToClipboard } from '../lib/clipboard';

type ShareKind = 'family' | 'new';

/**
 * 直连入口的域名：只挂一条 AAAA 记录，直指服务器本身。
 *
 * 链路上没有 CDN：服务端自己用 Let's Encrypt 证书终结 TLS，
 * 再反代到后端端口，所以这条是 https，比裸 http 安全。
 * 用它而不是用地址，是为了不把主人的真实公网 IP 摆进链接里。
 *
 * 具体域名来自构建期注入的 VITE_DIRECT_HOST（见 .env.production），
 * 仓库里只留一个 example.com 的兜底值 —— 开源版本不该带别人的域名。
 */
const V6_HOST: string =
  (import.meta.env.VITE_DIRECT_HOST as string | undefined) || 'direct.example.com';

/** 页面主入口（走 CDN 那条）。本地预览时用它兜底，避免把 localhost 发给别人 */
const PRIMARY_HOST: string =
  (import.meta.env.VITE_PRIMARY_HOST as string | undefined) || 'app.example.com';

/**
 * 双亲协作页：谁在这个家里、邀请码是多少、谁最近改了什么。
 *
 * 只做「看得见彼此」，不做权限分级：两个人写的是同一份记录，
 * 冲突由服务端按 updatedAt 取舍，页面不提供「覆盖对方」的按钮。
 *
 * 分享好友分两种名额，别混：
 *  - family → 对方加入这个家，和你共用同一份记录
 *  - new    → 对方开一个全新的家，两边数据互相看不到
 */
export function Coop() {
  const s = useApp();
  /* 分享文案与系统分享标题跟随「名称与图标」里改过的品牌名（没改就是「暖橙育儿台」） */
  const brandName = resolveBrand(brandFor(s)).name;
  const [hh, setHh] = useState<Household | null>(s.household);
  const [msg, setMsg] = useState('');
  const [rotating, setRotating] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  /** 改家名：只有发起人能改，两个人共用这个名字 */
  const [editHh, setEditHh] = useState(false);
  const [hhNameDraft, setHhNameDraft] = useState('');
  const [hhNameBusy, setHhNameBusy] = useState(false);
  const [hhNameErr, setHhNameErr] = useState('');
  const [regCodes, setRegCodes] = useState<RegCode[]>([]);
  const [makingCode, setMakingCode] = useState(false);
  /** 生成新码的弹层：先选「这张码能请几个人」再生成 */
  const [newCodeOpen, setNewCodeOpen] = useState(false);
  const [newQuota, setNewQuota] = useState(3);
  /** 正在改名额的那张码（null = 没开弹层） */
  const [quotaCode, setQuotaCode] = useState<RegCode | null>(null);
  const [quotaDraft, setQuotaDraft] = useState(1);
  const [quotaBusy, setQuotaBusy] = useState('');
  const [quotaErr, setQuotaErr] = useState('');
  const [shareQuota, setShareQuota] = useState(1);
  const [shareKind, setShareKind] = useState<ShareKind | null>(null);
  const [shareCode, setShareCode] = useState('');
  const [shareHhCode, setShareHhCode] = useState('');
  const [shareBusy, setShareBusy] = useState(false);
  const [shareErr, setShareErr] = useState('');
  const [shareMsg, setShareMsg] = useState('');

  useEffect(
    function () {
      let alive = true;
      void refreshHousehold();
      void fetchHousehold().then(function (h) {
        if (alive && h) setHh(h);
      });
      return function () {
        alive = false;
      };
    },
    []
  );

  const me = s.user;
  const members = hh ? hh.members : s.household ? s.household.members : [];
  const code = hh ? hh.code : s.household ? s.household.code : '';
  const hhName = hh ? hh.name : s.household ? s.household.name : '宝宝的家';
  const isOwner = Boolean(me && me.role === 'owner');
  /** 服务器主人 = 最早那个家的发起人；只有他能把「新家」名额送人 */
  const isHost = Boolean(hh && hh.isHost);
  const local = s.phase === 'local';

  // 注册邀请码只有发起人能看，非发起人发了也只会 403，干脆不请求
  useEffect(
    function () {
      if (!isOwner || local) return;
      let alive = true;
      void fetchRegCodes().then(function (list) {
        if (alive) setRegCodes(list);
      });
      return function () {
        alive = false;
      };
    },
    [isOwner, local]
  );

  /** 还有名额的码（用满的归到已用完，不占上面的位置） */
  const unusedCodes = regCodes.filter(function (c) {
    return c.remaining > 0;
  });
  const usedCodes = regCodes.filter(function (c) {
    return c.remaining <= 0;
  });
  /** 手上还剩多少邀请名额 —— 不是「几张码」，一张 5 人的码就是 5 个 */
  const leftTotal = unusedCodes.reduce(function (n, c) {
    return n + c.remaining;
  }, 0);

  /** 最近改动：按署名时间倒序，只取有 by 的（本机旧数据没有署名就不列） */
  const recent = s.events
    .filter(function (e) {
      return e.by && !e.deletedAt;
    })
    .sort(function (a, b) {
      return String(b.byAt || b.updatedAt || '').localeCompare(String(a.byAt || a.updatedAt || ''));
    })
    .slice(0, 8);

  /**
   * 复制到剪贴板：实现挪到 lib/clipboard，来源弹层的「复制引文」共用同一套
   * （先同步 execCommand，失败再退 clipboard API，注释见那边）。
   */
  async function tryCopy(text: string): Promise<boolean> {
    return copyToClipboard(text);
  }

  async function copyText(text: string, okMsg: string) {
    if (!text) return;
    if (await tryCopy(text)) setMsg(okMsg);
    else setMsg('复制没成功，请手动抄下：' + text);
  }

  /** 弹层里的复制：提示要显示在弹层内部，页面底部那条被挡住了 */
  async function copyInShare(text: string, okMsg: string) {
    if (!text) return;
    if (await tryCopy(text)) setShareMsg(okMsg);
    else setShareMsg('复制没成功，请手动抄下：' + text);
  }

  async function copyCode() {
    await copyText(code, '家庭邀请码已复制，发给另一半即可');
  }

  /**
   * 分享用的域名：本机 / 局域网 / 裸 IP 发出去对方都打不开，统一换成公网域名。
   * 已经是在公网域名上打开的，就沿用当前 origin。
   */
  function shareBase(): string {
    const h = (typeof location !== 'undefined' ? location.hostname : '') || '';
    const isLocal =
      !h ||
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h.indexOf(':') >= 0 || // 裸 IPv6 字面量，发给别人多半打不开
      h === V6_HOST || // 在 IPv6 直连域名上打开的：① 那条必须换回走隧道的域名
      /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(h);
    return isLocal ? 'https://' + PRIMARY_HOST : location.origin;
  }

  /** 方式一：走 Cloudflare 隧道，家里 WiFi / 手机流量 / 公司网络都能开 */
  function domainLink(kind: ShareKind): string {
    return buildInviteUrl(shareBase(), shareCode, kind === 'family' ? shareHhCode : '');
  }

  /**
   * 方式二：IPv6 直连（work 子域，只有 AAAA 记录，直指这台手机）。
   *
   * 为什么不写地址：真实 IPv6 摆进链接，转发到群里谁都能看见、顺手就能扫端口。
   * 域名背后是手机上的 Caddy（Let's Encrypt 证书）→ 本机 8800，所以是 https。
   * 只有 AAAA 记录意味着这条只在能上 IPv6 的网络里打得开 —— 这是它的代价。
   */
  function directLink(kind: ShareKind): string {
    return buildInviteUrl('https://' + V6_HOST, shareCode, kind === 'family' ? shareHhCode : '');
  }

  /**
   * 整段文案：两条链接，一条走隧道，一条 IPv6 直连（写域名，不写地址）。
   *
   * 两条都给的理由：隧道那条什么网络都能打开，但多绕一跳；直连那条不过 Cloudflare，
   * 打开更快，代价是只有能上 IPv6 的网络才打得开。让 TA 两条都留着，哪条不行换另一条。
   */
  function shareText(kind: ShareKind): string {
    const heads =
      kind === 'family'
        ? [
            '我在用「' + brandName + '」记孕期和宝宝的事，邀请你加入我们家一起记。',
            '',
            '记录都存在我家里那台手机上，换设备用同一个账号登录会自动同步，不用导出导入。',
          ]
        : [
            '送你一个「' + brandName + '」的名额，可以自己开一个家，记孕期和宝宝的事。',
            '',
            '记录都存在家里那台手机上（我这边看不到你家的内容），换设备用同一个账号登录会自动同步。',
          ];
    const links = [
      '点开链接，邀请码已经填好了：',
      '',
      '① 域名（推荐，什么网络都能打开）',
      domainLink(kind),
      '',
      '② 高速直连（更快，只支持 IPv6 网络）',
      directLink(kind),
    ];
    const tail =
      kind === 'family'
        ? [
            '',
            '· ① 走 Cloudflare，家里 WiFi / 手机流量 / 公司网络都能打开，平时用这条。',
            '· ② 不经过 Cloudflare，少绕一跳、打开更快，也是 https 加密；但只有能上 IPv6 的网络才打得开（手机流量一般可以，公司或学校 WiFi 常常不行）。',
            '',
            '打开后想个用户名和密码就能进。注册好之后我们看的是同一份记录，谁改了对方都能看到。',
            '（链接打不开的话也能手动填：注册邀请码 ' + shareCode + '，家庭邀请码 ' + shareHhCode + '）',
          ]
        : [
            '',
            '· ① 走 Cloudflare，什么网络都能打开，平时用这条。',
            '· ② 不经过 Cloudflare，少绕一跳、打开更快，也是 https 加密；但只有能上 IPv6 的网络才打得开。',
            '',
            '「家庭邀请码」那一栏留空 —— 会给你开一个新的家，你家的数据只有你能看到。',
            '（链接打不开的话也能手动填：注册邀请码 ' + shareCode + '，家庭邀请码留空）',
          ];
    return heads.concat(links, tail).join('\n');
  }

  /** 优先复用还没用掉的名额：服务端一个账号最多留 10 个未用，别为打开面板就多造一个 */
  async function openShare(kind: ShareKind) {
    setShareKind(kind);
    setShareErr('');
    setShareMsg('');
    setShareHhCode(kind === 'family' ? code : '');
    let reuse = '';
    let reuseQuota = 1;
    for (let i = 0; i < regCodes.length; i++) {
      const c = regCodes[i];
      if (c.remaining > 0 && c.kind === kind) {
        reuse = c.code;
        reuseQuota = c.maxUses;
        break;
      }
    }
    if (reuse) {
      setShareCode(reuse);
      setShareQuota(reuseQuota);
      return;
    }
    await makeShareCode(kind);
  }

  async function makeShareCode(kind: ShareKind) {
    setShareBusy(true);
    setShareCode('');
    setShareMsg('');
    const r = await createRegCode(kind, shareQuota);
    setShareBusy(false);
    if (!r.ok) {
      setShareErr(r.error || '生成失败，稍后再试');
      return;
    }
    setShareErr('');
    setShareCode(r.code);
    setShareQuota(r.maxUses);
    setRegCodes(function (prev) {
      return prev.concat([
        {
          code: r.code,
          createdAt: new Date().toISOString(),
          used: false,
          usedBy: '',
          usedAt: '',
          maxUses: r.maxUses,
          usedCount: 0,
          usedNames: [],
          remaining: r.maxUses,
          kind: kind,
        },
      ]);
    });
  }

  function closeShare() {
    setShareKind(null);
    setShareCode('');
    setShareErr('');
    setShareMsg('');
  }

  async function systemShare() {
    if (!shareKind) return;
    const text = shareText(shareKind);
    // WebView 83 没有 navigator.share，桌面 Chrome 有；有就用系统分享，否则退回复制
    const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string }) => Promise<void> };
    if (typeof nav.share === 'function') {
      try {
        await nav.share({ title: brandName, text: text });
        setShareMsg('已发送到系统分享');
        return;
      } catch {
        // 用户取消或系统拒绝，退回复制，不报错
      }
    }
    await copyInShare(text, '这个环境没有系统分享，已复制，粘贴给好友就行');
  }

  /** 生成一张新码，名额取弹层里选的值 */
  async function doNewRegCode(quota: number) {
    setMakingCode(true);
    const r = await createRegCode('family', quota);
    setMakingCode(false);
    if (!r.ok) {
      setMsg(r.error || '生成失败');
      return;
    }
    setNewCodeOpen(false);
    setRegCodes(function (prev) {
      return prev.concat([
        {
          code: r.code,
          createdAt: new Date().toISOString(),
          used: false,
          usedBy: '',
          usedAt: '',
          maxUses: r.maxUses,
          usedCount: 0,
          usedNames: [],
          remaining: r.maxUses,
          kind: 'family',
        },
      ]);
    });
    setMsg('新的注册邀请码已生成：' + r.code + '（可邀请 ' + r.maxUses + ' 人）');
  }

  /**
   * 改一张码的名额。传 absolute 直接设成该值（弹层里用），
   * 传 delta 在当前值上加减（分享弹层里的小步进器用）。
   */
  async function doSetQuota(code: string, next: number, onErr?: (m: string) => void) {
    if (quotaBusy) return;
    const fail = onErr || setQuotaErr;
    const n = Math.max(1, Math.min(Math.round(next) || 1, REG_CODE_MAX_USES));
    const cur = regCodes.filter(function (c) {
      return c.code === code;
    })[0];
    if (cur && n === cur.maxUses) {
      if (!onErr) setQuotaCode(null);
      return;
    }
    if (cur && n < cur.usedCount) {
      fail('这张码已经有人用了，名额不能小于 ' + cur.usedCount + ' 人');
      return;
    }
    setQuotaBusy(code);
    setQuotaErr('');
    const r = await setRegCodeQuota(code, n);
    setQuotaBusy('');
    if (!r.ok) {
      fail(r.error);
      return;
    }
    setRegCodes(function (prev) {
      return prev.map(function (c) {
        if (c.code !== code) return c;
        return {
          ...c,
          maxUses: r.maxUses,
          remaining: Math.max(0, r.maxUses - c.usedCount),
          used: c.usedCount >= r.maxUses,
        };
      });
    });
    if (code === shareCode) setShareQuota(r.maxUses);
    if (!onErr) setQuotaCode(null);
    setMsg('「' + code + '」现在可以邀请 ' + r.maxUses + ' 人');
  }

  /** 打开「改家名」：草稿先用当前名字，改坏了还能取消 */
  function openHhEdit() {
    setHhNameDraft(hhName);
    setHhNameErr('');
    setEditHh(true);
  }

  /** 发起人切换成员权限：成员 ⇄ 只读（只读能看全部记录/知识，写入口被服务端挡住） */
  async function toggleMemberRole(m: { username: string; displayName: string; role: string }) {
    if (!isOwner || m.role === 'owner') return;
    const next: 'member' | 'viewer' = m.role === 'viewer' ? 'member' : 'viewer';
    const r = await setMemberRole(m.username, next);
    if (!r.ok) {
      toast(r.error || '没改成，稍后再试');
      return;
    }
    await refreshHousehold();
    const h = await fetchHousehold();
    if (h) setHh(h);
    toast(next === 'viewer' ? '已把「' + m.displayName + '」设为只读' : '已把「' + m.displayName + '」改回成员');
  }

  async function saveHhName() {
    const v = hhNameDraft.trim();
    if (!v) {
      setHhNameErr('名字不能为空。');
      return;
    }
    if (v.length > 12) {
      setHhNameErr('最多 12 个字符。');
      return;
    }
    if (v === hhName) {
      setEditHh(false);
      return;
    }
    setHhNameBusy(true);
    const r = await saveHouseholdName(v);
    setHhNameBusy(false);
    if (!r.ok) {
      setHhNameErr(r.error);
      return;
    }
    setHh(function (prev) {
      const base: Household = prev || s.household || { name: '宝宝的家', code: '', createdAt: '', members: [] };
      return { ...base, name: v };
    });
    setEditHh(false);
    setMsg('家名已改成「' + v + '」');
    void refreshHousehold();
  }

  async function doRotate() {
    setRotating(true);
    const r = await rotateInvite();
    setRotating(false);
    setConfirmRotate(false);
    if (r.ok) {
      // 不依赖 hh 是否已加载：以服务端返回的新码为准直接覆盖显示
      setHh(function (prev) {
        const base: Household = prev ||
          s.household || { name: '宝宝的家', code: '', createdAt: '', members: [] };
        return { ...base, code: r.code };
      });
      setMsg('邀请码已更换，旧码立即失效');
      void refreshHousehold();
    } else {
      setMsg(r.error || '换码失败');
    }
  }

  return (
    <div className="page page--coop">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">两个人 · 一份记录</div>
          <h1 className="topbar__title">双亲协作</h1>
        </div>
      </div>

      {local ? (
        <div className="note note--mild">
          <Icon name="info" />
          <span>
            当前是「仅本机使用」模式：数据只在这台设备，别人看不到也改不了。想和另一半共用，回到登录页登录即可。
          </span>
        </div>
      ) : null}

      <div className="section">
        <SectionHead
          title="当前身份"
          sub={local ? '未登录' : '登录后看到的都是同一份数据'}
          action={!local && isOwner ? '改家名' : undefined}
          onAction={openHhEdit}
        />
        <div className="card">
          <div className="hstack">
            <span className="coop__avatar">{avatarOf(me ? me.displayName : '本机')}</span>
            <div className="grow">
              <div className="row__title">
                {me ? me.displayName : '仅本机使用'}
                {me ? <span className="coop__at">@{me.username}</span> : null}
              </div>
              <div className="row__sub">
                {local
                  ? '数据存在这台设备的浏览器里'
                  : me
                    ? roleLabel(me.role) + ' · ' + hhName + ' · 最近活跃 ' + fmtDot(me.lastSeenAt.slice(0, 10))
                    : '—'}
              </div>
            </div>
            {me ? (
              <span className={'badge badge--' + (me.role === 'owner' ? 'ok' : 'muted')}>{roleLabel(me.role)}</span>
            ) : null}
          </div>
        </div>
      </div>

      {!local ? (
        <div className="section">
          <SectionHead title="分享好友" sub="两种名额，拿到的人进的地方不一样" />
          <div className="share">
            <button className="share__card" type="button" disabled={!isOwner} onClick={() => void openShare('family')}>
              <span className="share__ico">
                <Icon name="users" size={20} />
              </span>
              <span className="share__body">
                <span className="share__t">邀请家人加入这个家</span>
                <span className="share__d">
                  {isOwner ? 'TA 注册后和你共用同一份记录，能看也能改' : '只有发起人能发名额；你可以把 6 位家庭码给 TA'}
                </span>
              </span>
              <span className="share__go">
                <Icon name="chevron" size={16} />
              </span>
            </button>
            <button className="share__card" type="button" disabled={!isHost} onClick={() => void openShare('new')}>
              <span className="share__ico share__ico--alt">
                <Icon name="share" size={20} />
              </span>
              <span className="share__body">
                <span className="share__t">送朋友一个自己的家</span>
                <span className="share__d">
                  {isHost ? 'TA 开一个全新的家，两边数据互相看不到' : '只有服务器主人能发这种名额'}
                </span>
              </span>
              <span className="share__go">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          </div>
          <div className="note">
            <Icon name="shieldCheck" />
            <span>注册码可以设名额：默认请一个人，也能一次请几个人。发出去之后照样能改，不用担心发早了。</span>
          </div>
        </div>
      ) : null}

      {!local ? (
        <div className="section">
          <SectionHead
            title="家庭邀请码"
            sub={isOwner ? '6 位 · 决定加入哪个家 · 发给 TA 注册时填' : '只有发起人能换码'}
            action={isOwner ? '换一个' : undefined}
            onAction={isOwner ? () => setConfirmRotate(true) : undefined}
          />
          <div className="card">
            <div className="coop__code" aria-label={'邀请码 ' + (code || '未取到')}>
              {(code || '——').split('').map(function (c, i) {
                return (
                  <span className="coop__code-ch" key={i}>
                    {c}
                  </span>
                );
              })}
            </div>
            <button className="btn btn--block mt3" type="button" onClick={() => void copyCode()} disabled={!code}>
              <Icon name="copy" size={17} /> 复制邀请码
            </button>
            <div className="note">
              <Icon name="shieldCheck" />
              <span>
                这是「家庭邀请码」，只决定加入哪个家，不是登录密码。对方注册时还要填一个由服务端发放的「注册邀请码」（8 位）。
                换码后旧码立刻失效，已加入的成员不受影响。
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {!local && isOwner ? (
        <div className="section">
          <SectionHead
            title="注册邀请码"
            sub={
              leftTotal
                ? '8 位 · 还能邀请 ' + leftTotal + ' 人（共 ' + unusedCodes.length + ' 张码在用）'
                : '8 位 · 名额用完了，再生成一张才能请人'
            }
            action={makingCode ? undefined : '生成新的'}
            onAction={() => {
              setQuotaErr('');
              setNewQuota(3);
              setNewCodeOpen(true);
            }}
          />
          <div className="card card--flush">
            {unusedCodes.length ? (
              unusedCodes.map(function (c) {
                return (
                  <div className="row coop__code-row" key={c.code}>
                    <span className="row__icon">
                      <Icon name="key" size={18} />
                    </span>
                    <span className="row__body">
                      <span className="row__title coop__regcode">{c.code}</span>
                      <span className="row__sub">
                        {c.kind === 'new' ? '新家名额 · ' : ''}
                        {c.usedCount > 0
                          ? '已邀请 ' + c.usedCount + ' 人，还能邀请 ' + c.remaining + ' 人'
                          : '还能邀请 ' + c.remaining + ' 人'}
                      </span>
                    </span>
                    <span className="row__trail coop__code-acts">
                      <button
                        className="coop__mini"
                        type="button"
                        aria-label={'复制 ' + c.code}
                        data-regcopy={c.code}
                        onClick={() => void copyText(c.code, '注册邀请码已复制：' + c.code)}
                      >
                        <Icon name="copy" size={15} />
                      </button>
                      <button
                        className="coop__mini coop__mini--text"
                        type="button"
                        aria-label={'设置 ' + c.code + ' 的邀请人数'}
                        data-regquota={c.code}
                        onClick={() => {
                          setQuotaErr('');
                          /* 草稿要跟着这张码走：不铺这一步，弹层永远显示 1 人，
                             点保存就把 5 人的码压回 1 人 —— 比没有这个功能还糟。 */
                          setQuotaDraft(c.maxUses);
                          setQuotaCode(c);
                        }}
                      >
                        名额
                      </button>
                    </span>
                  </div>
                );
              })
            ) : (
              <div className="row">
                <span className="row__icon">
                  <Icon name="alert" size={18} />
                </span>
                <span className="row__body">
                  <span className="row__title">没有可用的注册邀请码</span>
                  <span className="row__sub">点右上角「生成新的」，选好人数再发给要开号的人</span>
                </span>
              </div>
            )}
            {usedCodes.length ? (
              <div className="row coop__regcode-used">
                <span className="row__icon">
                  <Icon name="check" size={18} />
                </span>
                <span className="row__body">
                  <span className="row__title">已完成 {usedCodes.length} 张</span>
                  <span className="row__sub">
                    {usedCodes
                      .map(function (c) {
                        const who = c.usedNames.length
                          ? c.usedNames
                              .map(function (u) {
                                return nameOf(u, members);
                              })
                              .join('、')
                          : nameOf(c.usedBy, members);
                        return c.code + ' → ' + who;
                      })
                      .join(' · ')}
                  </span>
                </span>
              </div>
            ) : null}
          </div>
          <div className="note">
            <Icon name="info" />
            <span>
              注册邀请码管的是「这张码还能让几个人开号」：生成时选人数，每注册一个人扣一格，用满作废。
              发出去之后发现不够用，点码右侧的「名额」就能加 —— 不用让已经发出的码失效。
              家庭邀请码解决的是另一个问题：「和谁共享数据」。两个都要填，缺一不可。
            </span>
          </div>
        </div>
      ) : null}

      <div className="section">
        <SectionHead title="家庭成员" sub={members.length ? members.length + ' 人' : '还没有成员信息'} />
        <div className="card card--flush">
          {members.length ? (
            members.map(function (m) {
              const self = me && m.username === me.username;
              return (
                <div className="row" key={m.username}>
                  <span className="coop__avatar coop__avatar--sm">{avatarOf(m.displayName)}</span>
                  <span className="row__body">
                    <span className="row__title">
                      {m.displayName}
                      {self ? <span className="coop__self">（我）</span> : null}
                    </span>
                    <span className="row__sub">
                      @{m.username} · 加入于 {fmtDot(m.createdAt.slice(0, 10))}
                    </span>
                  </span>
                  <span className="row__trail coop__member-acts">
                    <span className={'badge badge--' + (m.role === 'owner' ? 'ok' : 'muted')}>{roleLabel(m.role)}</span>
                    {isOwner && m.role !== 'owner' ? (
                      <button
                        className="btn btn--sm coop__member-role"
                        type="button"
                        data-member-role={m.username}
                        data-member-role-next={m.role === 'viewer' ? 'member' : 'viewer'}
                        onClick={() => void toggleMemberRole(m)}
                      >
                        {m.role === 'viewer' ? '改回成员' : '设为只读'}
                      </button>
                    ) : null}
                  </span>
                </div>
              );
            })
          ) : (
            <div className="row">
              <span className="row__icon">
                <Icon name="users" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">只有你一个人</span>
                <span className="row__sub">把邀请码发给另一半，TA 注册后就会出现在这里</span>
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="section">
        <SectionHead title="数据概况" sub="两个人看到的是同一份" />
        <div className="card">
          <div className="coop__stats">
            <div className="coop__stat">
              <div className="coop__stat-v">{s.events.filter(function (e) { return !e.deletedAt; }).length}</div>
              <div className="coop__stat-k">条记录</div>
            </div>
            <div className="coop__stat">
              <div className="coop__stat-v">{members.length || 1}</div>
              <div className="coop__stat-k">位成员</div>
            </div>
            <div className="coop__stat">
              <div className="coop__stat-v">{s.storage === 'synced' ? '已同步' : '本机'}</div>
              <div className="coop__stat-k">存储状态</div>
            </div>
          </div>
          <div className="row__sub mt2">
            {s.lastSync ? '最近同步 ' + s.lastSync : '还没有同步记录'}
            {hh && hh.state ? ' · 服务端 ' + hh.state.events + ' 条' : ''}
          </div>
          <button
            className="btn btn--block mt3"
            type="button"
            disabled={s.syncing || local}
            onClick={async function () {
              await syncNow();
              await refreshHousehold();
              setMsg('已同步：两端记录已合并');
            }}
          >
            <Icon name="clock" size={17} /> {s.syncing ? '同步中…' : '立即同步'}
          </button>
          <div className="note">
            <Icon name="info" />
            <span>
              两个人同时记录也不会互相覆盖：每条记录带唯一 ID 和修改时间，合并时保留较新的那条。同一条被双方都改过时，后改的生效。
            </span>
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="最近改动" sub="谁在什么时候记了什么" />
        <div className="card card--flush">
          {recent.length ? (
            recent.map(function (e) {
              return (
                <div className="row" key={e.id}>
                  <span className="coop__avatar coop__avatar--sm">{avatarOf(nameOf(e.by, members))}</span>
                  <span className="row__body">
                    <span className="row__title">
                      {nameOf(e.by, members)} · {EVENT_LABEL[e.type] || e.type}
                    </span>
                    <span className="row__sub">
                      {fmtDot(String(e.byAt || e.updatedAt || '').slice(0, 10))}
                      {e.note ? ' · ' + e.note : ''}
                    </span>
                  </span>
                </div>
              );
            })
          ) : (
            <div className="row">
              <span className="row__icon">
                <Icon name="activity" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">还没有带署名的记录</span>
                <span className="row__sub">登录后新记的每一条都会自动标上「谁写的」</span>
              </span>
            </div>
          )}
        </div>
      </div>

      {msg ? (
        <div className="note mt3" role="status">
          <Icon name="check" />
          <span>{msg}</span>
        </div>
      ) : null}

      <div className="section">
        <SectionHead title="账号" />
        <div className="card card--flush">
          {local ? (
            <button className="row" type="button" onClick={backToLogin}>
              <span className="row__icon">
                <Icon name="lock" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">登录 / 创建账号</span>
                <span className="row__sub">登录后与另一半共用同一份记录</span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          ) : (
            <>
              <button className="row" type="button" onClick={() => setConfirmOut(true)}>
                <span className="row__icon">
                  <Icon name="user" size={18} />
                </span>
                <span className="row__body">
                  <span className="row__title">退出登录</span>
                  <span className="row__sub">退出后本机缓存仍在，重新登录会合并回来</span>
                </span>
                <span className="row__trail">
                  <Icon name="chevron" size={16} />
                </span>
              </button>
              <button
                className="row"
                type="button"
                onClick={async function () {
                  await useOfflineMode();
                }}
              >
                <span className="row__icon">
                  <Icon name="shield" size={18} />
                </span>
                <span className="row__body">
                  <span className="row__title">改为仅本机使用</span>
                  <span className="row__sub">不再连接服务端，别人看不到这台设备上的记录</span>
                </span>
                <span className="row__trail">
                  <Icon name="chevron" size={16} />
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      <Disclaimer />

      <Sheet open={newCodeOpen} title="生成注册邀请码" onClose={() => setNewCodeOpen(false)}>
        <div className="stack">
          <div className="note note--mild">
            <Icon name="info" />
            <span>
              先决定这张码能请几个人：每注册一个人扣一格，用满作废。发出去之后也能再改，
              不用让已经发出去的码失效。
            </span>
          </div>
          <div className="field__label">这张码可以邀请几个人</div>
          <QuotaPicker value={newQuota} min={1} busy={makingCode} onChange={setNewQuota} />
          <div className="field__hint">
            {newQuota === 1
              ? '只请一个人：适合只发给另一半，谁先用就是谁的。'
              : '请 ' + newQuota + ' 个人：同一条消息可以发到家庭群里，谁先用都不会挤掉别人。'}
          </div>
          {quotaErr ? (
            <div className="note note--danger" role="alert">
              <Icon name="alert" />
              <span>{quotaErr}</span>
            </div>
          ) : null}
          <button
            className="btn btn--primary btn--block"
            type="button"
            data-regnew-go="1"
            disabled={makingCode}
            onClick={() => void doNewRegCode(newQuota)}
          >
            <Icon name="key" size={17} /> {makingCode ? '生成中…' : '生成可邀请 ' + newQuota + ' 人的码'}
          </button>
          <button className="btn btn--block" type="button" onClick={() => setNewCodeOpen(false)}>
            取消
          </button>
          <div className="note note--mild">
            <Icon name="info" />
            <span>
              这样的码只能让新成员加入<strong>你家</strong>。要让朋友另开一个完全独立的家，
              用「邀请家人加入」旁边的「新家名额」，那是另一套东西，只有服务器主人能发。
            </span>
          </div>
        </div>
      </Sheet>

      <Sheet open={quotaCode !== null} title="设置邀请人数" onClose={() => setQuotaCode(null)}>
        <div className="stack">
          {quotaCode ? (
            <>
              <div className="share__block">
                <div className="share__k">注册邀请码</div>
                <div className="share__v share__v--mono">{quotaCode.code}</div>
              </div>
              <div className="field__label">这张码可以邀请几个人</div>
              <QuotaPicker
                value={quotaDraft}
                min={Math.max(1, quotaCode.usedCount)}
                busy={quotaBusy === quotaCode.code}
                onChange={setQuotaDraft}
              />
              <div className="field__hint">
                {quotaCode.usedCount
                  ? '已经有 ' + quotaCode.usedCount + ' 个人用这张码进来了，名额不能小于这个数。'
                  : '还没有人用过这张码，想改多少都行。'}
              </div>
              {quotaErr ? (
                <div className="note note--danger" role="alert">
                  <Icon name="alert" />
                  <span>{quotaErr}</span>
                </div>
              ) : null}
              <button
                className="btn btn--primary btn--block"
                type="button"
                data-regquota-save="1"
                disabled={quotaBusy === quotaCode.code}
                onClick={() => void doSetQuota(quotaCode.code, quotaDraft)}
              >
                <Icon name="check" size={17} />
                {quotaBusy === quotaCode.code ? '保存中…' : '保存名额'}
              </button>
              <button className="btn btn--block" type="button" onClick={() => setQuotaCode(null)}>
                取消
              </button>
              <div className="note note--mild">
                <Icon name="info" />
                <span>
                  名额只影响「还能再注册几个人」，已经进来的成员一个都不会被踢出去。
                </span>
              </div>
            </>
          ) : null}
        </div>
      </Sheet>

      <Sheet open={shareKind !== null} title={shareKind === 'new' ? '送朋友一个名额' : '邀请家人加入'} onClose={closeShare} tall>
        {shareKind ? (
          <div className="stack">
            {shareBusy ? (
              <div className="note note--mild">
                <Icon name="clock" />
                <span>正在生成名额…</span>
              </div>
            ) : null}

            {shareErr ? (
              <div className="note note--danger" role="alert">
                <Icon name="alert" />
                <span>{shareErr}</span>
              </div>
            ) : null}

            {!shareBusy && shareCode ? (
              <>
                <div className="share__block">
                  <div className="share__k">注册邀请码 · 8 位 · 可邀请 {shareQuota} 人</div>
                  <div className="share__v share__v--mono">{shareCode}</div>
                </div>

                {/* 名额就地可调：发到家庭群前常常发现「差一个人」，不用回去重建一张 */}
                <div className="quota-inline">
                  <span className="quota-inline__k">这张码还能请几个人</span>
                  <QuotaPicker
                    value={shareQuota}
                    min={1}
                    compact
                    busy={quotaBusy === shareCode}
                    onChange={(n) => void doSetQuota(shareCode, n, setShareErr)}
                  />
                </div>
                <div className="share__hint">
                  名额按人扣：发到群里谁先用都不会挤掉别人，用满这张码自动失效。
                </div>

                {shareKind === 'family' ? (
                  <div className="share__block">
                    <div className="share__k">家庭邀请码 · 6 位</div>
                    <div className="share__v">{shareHhCode}</div>
                  </div>
                ) : (
                  <div className="note note--mild">
                    <Icon name="info" />
                    <span>这种名额不要家庭邀请码：对方注册时留空，系统会给他开一个新的家。</span>
                  </div>
                )}

                <div className="note note--mild">
                  <Icon name="server" />
                  <span>
                    记录都存在<strong>家里这台手机</strong>上（它就是服务器）。换设备用同一个账号登录会自动同步过来，不用导出、不用导入。
                  </span>
                </div>

                <div className="share__k share__k--strong">① 域名链接（推荐）</div>
                <div className="share__link">
                  <div className="share__url" data-link-domain="1">{domainLink(shareKind)}</div>
                  <button
                    className="btn btn--sm"
                    type="button"
                    data-copy-domain="1"
                    onClick={() => void copyInShare(domainLink(shareKind), '域名链接已复制')}
                  >
                    <Icon name="copy" size={14} /> 复制这条
                  </button>
                </div>
                <div className="share__hint">
                  走 Cloudflare：家里 WiFi、手机流量、公司网络都能打开，平时发这一条。
                </div>

                <div className="share__k share__k--strong">② 高速直连（更快，仅 IPv6 网络）</div>
                <div className="share__link">
                  <div className="share__url" data-link-direct="1">{directLink(shareKind)}</div>
                  <button
                    className="btn btn--sm"
                    type="button"
                    data-copy-direct="1"
                    onClick={() => void copyInShare(directLink(shareKind), '直连链接已复制')}
                  >
                    <Icon name="copy" size={14} /> 复制这条
                  </button>
                </div>
                <div className="share__hint">
                  直连家里这台手机，不经过 Cloudflare，少绕一跳，打开更快；同样是 https 加密。代价是域名只解析 IPv6：<strong>只有能上 IPv6 的网络才打得开</strong>（手机流量一般可以，公司或学校 WiFi 常常不行）。
                </div>

                <div className="share__k">整段文字预览</div>
                <pre className="share__text">{shareText(shareKind)}</pre>

                <button
                  className="btn btn--primary btn--block"
                  type="button"
                  data-share-copy="1"
                  onClick={() => void copyInShare(shareText(shareKind), '整段已复制，粘贴给好友就行')}
                >
                  <Icon name="copy" size={17} /> 复制整段文字
                </button>
                <button className="btn btn--block" type="button" onClick={() => void systemShare()}>
                  <Icon name="share" size={17} /> 用系统分享
                </button>
                <button
                  className="btn btn--block"
                  type="button"
                  data-share-regen="1"
                  disabled={shareBusy}
                  onClick={() => void makeShareCode(shareKind)}
                >
                  换一个新名额
                </button>

                {shareMsg ? (
                  <div className="note" role="status">
                    <Icon name="check" />
                    <span>{shareMsg}</span>
                  </div>
                ) : null}

                <div className="note note--mild">
                  <Icon name="info" />
                  <span>
                    {shareKind === 'family'
                      ? '对方要填两个码：注册邀请码决定「能不能开号」，家庭邀请码决定「加入哪个家」，缺一不可。'
                      : '对方只要一个码：注册后他自己就是新家的发起人，可以在他的家里再邀请别人。'}
                  </span>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </Sheet>

      <Sheet open={editHh} title="改个家名" onClose={() => setEditHh(false)}>
        <div className="stack">
          <label className="field">
            <span className="field__label">这个家叫什么</span>
            <input
              className="input"
              type="text"
              value={hhNameDraft}
              maxLength={12}
              placeholder="例如 小满的家"
              data-hh-name="1"
              onChange={(e) => setHhNameDraft(e.target.value)}
            />
            <span className="field__hint">最多 12 个字符，会显示在家里的各个页面上。</span>
          </label>
          {hhNameErr ? (
            <div className="note note--danger" role="alert">
              <Icon name="alert" />
              <span>{hhNameErr}</span>
            </div>
          ) : null}
          <button className="btn btn--primary btn--block" type="button" data-hh-save="1" disabled={hhNameBusy} onClick={saveHhName}>
            <Icon name="check" size={17} />
            {hhNameBusy ? '保存中…' : '保存'}
          </button>
          <button className="btn btn--block" type="button" onClick={() => setEditHh(false)}>
            取消
          </button>
        </div>
      </Sheet>

      <Sheet open={confirmRotate} title="更换邀请码" onClose={() => setConfirmRotate(false)}>
        <div className="stack">
          <div className="note note--mild">
            <Icon name="info" />
            <span>旧邀请码会立刻失效。已经加入的成员不受影响，只有还没注册的人需要用新码。</span>
          </div>
          <button className="btn btn--primary btn--block" type="button" disabled={rotating} onClick={doRotate}>
            {rotating ? '更换中…' : '确认更换'}
          </button>
          <button className="btn btn--block" type="button" onClick={() => setConfirmRotate(false)}>
            取消
          </button>
        </div>
      </Sheet>

      <Sheet open={confirmOut} title="退出登录" onClose={() => setConfirmOut(false)}>
        <div className="stack">
          <div className="note note--mild">
            <Icon name="info" />
            <span>退出后需要重新输入用户名和密码才能看到数据。本机已缓存的记录不会被删除。</span>
          </div>
          <button
            className="btn btn--danger btn--block"
            type="button"
            onClick={async function () {
              setConfirmOut(false);
              await signOut();
            }}
          >
            确认退出
          </button>
          <button className="btn btn--block" type="button" onClick={() => setConfirmOut(false)}>
            取消
          </button>
        </div>
      </Sheet>
    </div>
  );
}

/**
 * 名额选择器：一张注册码能请几个人。
 *
 * 用加减和一排快捷值，不做数字输入框 —— 手机上输数字要弹键盘，
 * 「3」按成「33」看不出错，而这里多一格的代价是多一个账号能进你家。
 */
function QuotaPicker(props: {
  value: number;
  min: number;
  busy?: boolean;
  compact?: boolean;
  onChange: (n: number) => void;
}) {
  const max = REG_CODE_MAX_USES;
  const min = Math.max(1, Math.min(props.min, max));
  const v = Math.max(min, Math.min(props.value, max));
  const presets = [1, 3, 5, 10];
  return (
    <div className={'quota' + (props.compact ? ' quota--compact' : '')}>
      <div className="quota__row">
        <button
          className="quota__btn"
          type="button"
          data-quota-dec="1"
          aria-label="减少一个名额"
          disabled={Boolean(props.busy) || v <= min}
          onClick={() => props.onChange(v - 1)}
        >
          −
        </button>
        <div className="quota__v">
          <span className="quota__num" data-quota-val={v}>
            {v}
          </span>
          <span className="quota__unit">人</span>
        </div>
        <button
          className="quota__btn"
          type="button"
          data-quota-inc="1"
          aria-label="增加一个名额"
          disabled={Boolean(props.busy) || v >= max}
          onClick={() => props.onChange(v + 1)}
        >
          +
        </button>
      </div>
      <div className="quota__presets">
        {presets.map(function (n) {
          return (
            <button
              key={n}
              type="button"
              className={'quota__chip' + (n === v ? ' quota__chip--on' : '')}
              data-quota-preset={n}
              disabled={Boolean(props.busy) || n < min}
              onClick={() => props.onChange(n)}
            >
              {n === 1 ? '就 1 人' : n + ' 人'}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 取名字首字做头像；中英文都只取一个字符宽度 */
function avatarOf(name: string): string {
  const t = (name || '').trim();
  if (!t) return '·';
  return t.slice(0, 1).toUpperCase();
}

/** 署名是 username，列表里换成 displayName 更好认 */
function nameOf(by: string | undefined, members: { username: string; displayName: string }[]): string {
  if (!by) return '未署名';
  for (let i = 0; i < members.length; i++) {
    if (members[i].username === by) return members[i].displayName;
  }
  return by;
}
