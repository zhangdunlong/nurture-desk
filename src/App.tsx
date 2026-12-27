import { useEffect, useState, type ReactNode } from 'react';
import { brandFor, initStore, markRecent, retryPull, skipWaiting, themeFor, useApp } from './data/store';
import { applyTheme } from './lib/theme/apply';
import { applyBrand, readBrandCache } from './lib/brand/apply';
import { BrandMark } from './ui/brand';
import { moduleIdOfPath } from './lib/layout/recent';
import { Sidebar, TabBar } from './ui/components';
import { Home } from './pages/Home';
import { Log } from './pages/Log';
import { FeePage } from './pages/FeePage';
import { Timeline } from './pages/Timeline';
import { Knowledge, SourcesPage } from './pages/Knowledge';
import { Metrics } from './pages/Metrics';
import { RedFlags } from './pages/RedFlags';
import { Me } from './pages/Me';
import { FuncCenter } from './pages/FuncCenter';
import { MealToday, MealPlan, MealShopping, MealKnow, MealDish } from './pages/Meal';
import { BirthToday, BirthLog, BirthSignals, BirthKnow } from './pages/Birth';
import { BirthCheckup } from './pages/BirthCheckup';
import { BirthNanny } from './pages/BirthNanny';
import { NbToday, NbFeed, NbDiaper, NbGrowth, NbCheck, NbPlan, NbKnow, NbRed } from './pages/Nb';
import { NbSleep } from './pages/NbSleep';
import { ReportWeek } from './pages/ReportWeek';
import { NbShift } from './pages/NbShift';
import { NbCare } from './pages/NbCare';
import { NamePage } from './pages/Name';
import { Pick } from './pages/Pick';
import { GrowthToday, GrowthChart, GrowthMile, GrowthFood, GrowthVac, GrowthKnow } from './pages/Growth';
import { Login } from './pages/Login';
import { Coop } from './pages/Coop';
import { News } from './pages/News';
import { StoryAll, StoryDetail, StoryMine, StoryToday } from './pages/Story';
import { StoryVoice } from './pages/StoryVoice';
import { Tour } from './pages/Tour';
import { GuestBar, ReadOnlyBar, WriteGate } from './ui/guest';
import { BabyBar } from './ui/baby-bar';
import { PictureDetail, PictureList } from './pages/Picture';
import { Setup } from './pages/Setup';
import { hasProfile } from './data/seed';
import { UpdateBar } from './ui/update';
import { AppUpdateHost } from './ui/app-update';
import { ToastHost } from './ui/toast';
import { QuickRecordHost, QuickRecordProvider } from './ui/quick-record';

function currentPath(): string {
  const h = window.location.hash.replace(/^#/, '');
  return h || '/';
}

function tabOf(path: string): string {
  if (path === '/') return 'home';
  if (path.indexOf('/log') === 0) return 'log';
  // 独立花费页是「记录」的延伸：高亮挂在记录这一栏下
  if (path.indexOf('/fee') === 0) return 'log';
  if (path.indexOf('/timeline') === 0) return 'timeline';
  if (path.indexOf('/func') === 0) return 'func';
  if (path.indexOf('/meal') === 0) return 'meal';
  if (path.indexOf('/birth') === 0) return 'birth';
  if (path.indexOf('/nb') === 0) return 'nb';
  if (path.indexOf('/name') === 0) return 'name';
  if (path.indexOf('/pick') === 0) return 'pick';
  if (path.indexOf('/growth') === 0) return 'growth';
  if (path.indexOf('/coop') === 0) return 'coop';
  if (path.indexOf('/story') === 0) return 'story';
  // 功能介绍是公开页，高亮挂在「我的」下面（没注册的人没有别的分组可挂）
  if (path.indexOf('/tour') === 0) return 'tour';
  if (path.indexOf('/news') === 0) return 'news';
  // 指标参考挂在「知识」这一栏下：它本质是知识的另一种组织方式（按数值查）
  if (path.indexOf('/metrics') === 0) return 'knowledge';
  if (path.indexOf('/knowledge') === 0 || path.indexOf('/redflags') === 0 || path.indexOf('/sources') === 0) return 'knowledge';
  return 'me';
}

/**
 * 「还在等数据」这一屏。
 *
 * 为什么需要它，而不是一行「正在读取本机数据…」：
 * 登录成功之后要拉一次全量记录，跨域 + 隧道的情况下这一步最慢 ——
 * 写死一行静止的文字，在任何超过五秒的等待里都像「卡死了」。
 * 所以这里有三件事：转动的圈、说明在等什么、以及超过 6 秒后给一条退路。
 *
 * 「先进入」不是妥协：本机 IndexedDB 里的东西本来就够渲染界面，
 * 后台那次 loadData 回来还会照常 emit，数据自己会补上。
 */
function Pulling({ pulling, hasLocal }: { pulling: boolean; hasLocal: boolean }) {
  const [sec, setSec] = useState(0);
  useEffect(function () {
    const t = window.setInterval(function () {
      setSec(function (n) {
        return n + 1;
      });
    }, 1000);
    return function () {
      window.clearInterval(t);
    };
  }, []);

  return (
    <div className="pulling" data-pulling={pulling ? 'remote' : 'local'} data-pulling-sec={sec}>
      <div className="pulling__ring" aria-hidden="true" />
      <div className="pulling__text">{pulling ? '正在取你家的记录…' : '正在打开本机记录…'}</div>
      <div className="pulling__hint">
        {pulling ? '从家里的服务器下载全部记录，网络慢时会久一点。' : '这一步只读本机，通常一瞬间。'}
      </div>
      {sec >= 6 ? (
        hasLocal ? (
          <button type="button" className="pulling__skip" onClick={skipWaiting}>
            先进入，稍后自动补上
          </button>
        ) : (
          /* 这台设备本机没有任何档案，唯一的数据来源就是服务端那一份。
             给「先进入」等于把人送到建档页，很容易顺手建出第二份档案，
             所以这里给的是「再试一次」，另外留一个显式的本机建档入口。 */
          <div className="pulling__acts">
            <button type="button" className="pulling__skip" onClick={retryPull}>
              再试一次
            </button>
            <button type="button" className="pulling__minor" onClick={skipWaiting}>
              网络一直不通，先在本机建档
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}

export default function App() {
  /* React 挂上了就告诉首屏骨架脚本一声：它那边 8 秒的「重来一次」定时器要停掉，
     否则每次正常启动都会被多刷一遍（见 index.html 里的自愈脚本）。 */
  useEffect(function () {
    const w = window as unknown as { __bootOk?: () => void };
    if (w.__bootOk) w.__bootOk();
  }, []);

  /* 提示条挂在最外层：登录页、建档页也要能提示 —— 「改了看不到」恰恰最常发生在
     用户停在某个页面上不动的时候。 */
  return (
    <>
      <AppInner />
      <UpdateBar />
      {/* App 壳（Android / 桌面）的更新检测与提示：网页版自己会跳过（返回 null） */}
      <AppUpdateHost />
    </>
  );
}

function AppInner() {
  const [path, setPath] = useState(currentPath());
  const s = useApp();
  const theme = themeFor(s);
  const brand = brandFor(s);

  /* 主题与背景：store 就绪后按当前账号写回 DOM（背景色/主色 CSS 变量、背景图层、meta theme-color）。
     ready 之前不写 —— 否则 main.tsx 用缓存预涂的主题会在本机主题读出来之前被冲成默认。 */
  useEffect(
    function () {
      if (!s.ready) return;
      applyTheme(theme);
    },
    [s.ready, theme]
  );

  /* 名称与图标：store 就绪后按当前账号写回 DOM（document.title、首屏骨架、localStorage 镜像）。
     与主题一样 ready 之前不写。 */
  useEffect(
    function () {
      if (!s.ready) return;
      applyBrand(brand);
    },
    [s.ready, brand]
  );

  useEffect(() => {
    initStore();
    const onHash = function () {
      setPath(currentPath());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return function () {
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  function go(next: string) {
    window.location.hash = next;
  }

  const tab = tabOf(path);
  /* 分发只看基路径，查询串单独传给需要的页面（?k= 定位知识条目、?node= 定位指标）。
     原来这里全是 path 与路由字符串的全等比较，带查询串就匹配不上、静默回落首页。 */
  const base = path.split('?')[0];
  const qs = path.slice(base.length);
  const whoNow = s.user ? s.user.username : '';
  /* 记住这个账号刚打开过哪个入口（「最近使用优先」用）。不阻塞渲染、不推送云端。 */
  useEffect(
    function () {
      if (s.phase === 'loading' || !s.ready) return;
      const id = moduleIdOfPath(base);
      if (id) void markRecent(id);
    },
    [base, s.phase, s.ready, whoNow]
  );
  let page: ReactNode;
  if (base === '/log') page = <Log go={go} qs={qs} />;
  else if (base === '/fee') page = <FeePage go={go} />;
  else if (base === '/timeline') page = <Timeline />;
  else if (base === '/func') page = <FuncCenter go={go} />;
  else if (base === '/knowledge') page = <Knowledge go={go} qs={qs} />;
  else if (base === '/redflags') page = <RedFlags go={go} />;
  else if (base === '/sources') page = <SourcesPage />;
  else if (base === '/birth') page = <BirthToday go={go} />;
  else if (base === '/birth/log') page = <BirthLog />;
  else if (base === '/birth/checkup') page = <BirthCheckup />;
  else if (base === '/birth/nanny') page = <BirthNanny go={go} />;
  else if (base === '/birth/signals') page = <BirthSignals />;
  else if (base === '/birth/know') page = <BirthKnow />;
  else if (base === '/nb') page = <NbToday go={go} />;
  else if (base === '/nb/feed') page = <NbFeed />;
  else if (base === '/nb/sleep') page = <NbSleep />;
  else if (base === '/report') page = <ReportWeek go={go} />;
  else if (base === '/nb/diaper') page = <NbDiaper />;
  else if (base === '/nb/growth') page = <NbGrowth />;
  else if (base === '/nb/check') page = <NbCheck />;
  else if (base === '/nb/shift') page = <NbShift />;
  else if (base === '/nb/care') page = <NbCare />;
  else if (base === '/nb/plan') page = <NbPlan />;
  else if (base === '/nb/know') page = <NbKnow />;
  else if (base === '/nb/red') page = <NbRed />;
  else if (base === '/meal') page = <MealToday go={go} />;
  else if (base.indexOf('/meal/dish') === 0) page = <MealDish />;
  else if (base === '/meal/plan') page = <MealPlan />;
  else if (base === '/meal/list') page = <MealShopping />;
  else if (base === '/meal/know') page = <MealKnow />;
  else if (base === '/name') page = <NamePage />;
  else if (base === '/pick') page = <Pick />;
  else if (base === '/growth') page = <GrowthToday go={go} />;
  else if (base === '/growth/chart') page = <GrowthChart go={go} />;
  else if (base === '/growth/milestone') page = <GrowthMile go={go} />;
  else if (base === '/growth/food') page = <GrowthFood go={go} />;
  else if (base === '/growth/vac') page = <GrowthVac go={go} />;
  else if (base === '/growth/know') page = <GrowthKnow />;
  else if (base === '/coop') page = <Coop />;
  else if (base === '/story') page = <StoryToday go={go} />;
  else if (base === '/story/all') page = <StoryAll go={go} qs={qs} />;
  else if (base === '/story/mine') page = <StoryMine go={go} />;
  // 有声绘本用源站的四位 sid 做路径（sc-0087 → /story/picture/0087）：
  // id 前面那截 sc- 是本地加的前缀，写进链接只是噪音。
  else if (base === '/story/picture') page = <PictureList go={go} />;
  else if (base.indexOf('/story/picture/') === 0) page = <PictureDetail sid={base.slice('/story/picture/'.length)} go={go} />;
  // 声音训练：必须排在下面的 /story/<id> 兜底之前，否则会被当成一篇 id 为 voice 的故事
  else if (base === '/story/voice') page = <StoryVoice go={go} />;
  // 单篇详情：/story/<id>。id 不存在由页面自己兜底，不在这里静默回落首页 ——
  // 回落首页会让「点了没反应」和「链接错了」变成同一种表现，分不清。
  else if (base.indexOf('/story/') === 0) page = <StoryDetail id={base.slice('/story/'.length)} go={go} />;
  else if (base === '/metrics') page = <Metrics qs={qs} go={go} />;
  else if (base === '/news') page = <News />;
  else if (base === '/tour') page = <Tour go={go} />;
  // 登录/注册从「整站门禁」改成了一个普通路由：游客在站内到处点，「去登录」只是换个页面，
  // 不该被弹回一屏白底登录卡、还把刚才看的路径丢掉。
  else if (base === '/login') page = <Login go={go} />;
  else if (base === '/me') page = <Me go={go} />;
  else page = <Home go={go} />;

  // 登录门禁：没登录就一条数据都不渲染，避免「先闪一下再挡」的观感
  if (s.phase === 'loading') {
    /* 骨架里的品牌块也读上次镜像：main.tsx 预涂完，React 接管时不能又闪回「育 / 暖橙育儿台」 */
    return (
      <div className="boot">
        <BrandMark scope={readBrandCache()} className="boot__mark" />
        <div className="boot__text">正在连接数据服务…</div>
      </div>
    );
  }
  /* 游客态不再整屏挡在登录页：
     · 本机有档案 → 按正常路由走，看得到旧记录；写操作由数据层（store.blockWrite）挡下，
       界面用 WriteGate 说明「这件事要登录」；
     · 本机没档案 → 没有数据可看，先把功能介绍给他（/login 例外，否则登录页点不进来）。 */
  if (s.phase === 'anon' && !hasProfile(s.profile) && base !== '/login') {
    page = <Tour go={go} />;
  }
  // 还没建档（没有可用的预产期口径）：先让本人自己填，代码里不留任何默认日期。
  // 游客走上面那条，不在这里逼他填日期 —— 填了也存不进去。
  /* 还在取服务端那份时不要进建档页：这台设备本机没档案，不代表这个家没档案。
     否则新手机登录后会先看到「先建一份档案」，顺手填一遍就多出一份不该有的档案。 */
  if (s.phase !== 'anon' && s.ready && !hasProfile(s.profile) && !s.pulling) return <Setup />;

  return (
    <QuickRecordProvider go={go}>
      <div className="app-shell">
        <Sidebar current={tab} path={path} onGo={go} />
        <main className="app">
          <GuestBar go={go} />
          <ReadOnlyBar />
          <BabyBar />
          {s.ready ? page : <Pulling pulling={s.pulling} hasLocal={hasProfile(s.profile)} />}
          <TabBar current={tab} onGo={go} />
          {/* 提示条放在 .app 里：fixed 定位要避开 .page 的入场动画（它带 transform，
              会把 fixed 后代钉在页面里而不是视口上），.app 上没有动画，安全。 */}
          <WriteGate go={go} />
          {/* 轻提示也在 .app 里：同样要避开 .page 的入场动画（那条动画带 transform，
              会把 fixed 后代钉在页面里）。 */}
          <ToastHost />
          {/* 快捷记录面板挂在壳层一次：首页/时间轴共用同一份草稿与面板，
              手机从底部弹出、桌面从右侧打开（见 app.css 的 .sheet 规则）。 */}
          <QuickRecordHost />
        </main>
      </div>
    </QuickRecordProvider>
  );
}
