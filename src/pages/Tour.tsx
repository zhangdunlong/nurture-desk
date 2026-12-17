import { brandFor, useApp, useOfflineMode } from '../data/store';
import { hasProfile } from '../data/seed';
import { Icon } from '../ui/icons';
import { BrandMark, BrandName } from '../ui/brand';
import { REPO_URL, repoShort } from '../lib/repo';

/**
 * 功能介绍页。
 *
 * 三件事决定了这一页的写法：
 *
 * 1. **内容是宣传物料的原文**（promo/01-推广策划案.md 里「产品当前真实具备的能力」表），
 *    不是现编的卖点。宣传物料里写了的这里才有，物料里没有的不许出现在这里 ——
 *    否则用户点进来找「AI 育儿助手」，会发现根本没有。
 * 2. **游客是第一读者**。所以这一页不读任何孕期数据（没有档案也能完整看完），
 *    结尾才提注册。先给价值，再要账号。
 * 3. **不吹**。宣传案里明确写了「不做医疗建议、不做带货」，这两条放在页面里当边界，
 *    比再堆三个功能点更能建立信任。
 */

interface Stage {
  key: string;
  icon: string;
  name: string;
  when: string;
  points: string[];
  fresh?: string;
}

const STAGES: Stage[] = [
  {
    key: 'pregnancy',
    icon: 'calendarCheck',
    name: '孕期',
    when: '建档 → 入院前',
    points: [
      '产检时间轴：每次查什么、什么时候查、过窗口了怎么办',
      '体重、血压、糖耐三时点数值按天存，复查时翻出来就能看',
      '报告单拍照跟着那次产检一起归档，三个月后要找 B 超单不用翻相册',
      '危险信号清单与权威来源，每条都标了出处',
    ],
    fresh: '本期新增：产检花费记账',
  },
  {
    key: 'admit',
    icon: 'file',
    name: '入院',
    when: '孕 32 周 → 出发',
    points: [
      '选品清单 66 件，按「入院那天怎么走」分组，顺产剖宫产分开标',
      '买完能记实付价格、自动汇总花费，也能自己加要买的东西',
      '待产包 32 件分 3 组：证件、妈妈、宝宝',
      '每件都写了现行标准与「别买」理由，不是越长越好',
    ],
    fresh: '本期新增：选品记价格与自选采购',
  },
  {
    key: 'postpartum',
    icon: 'heart',
    name: '产后',
    when: '出院 → 42 天复查',
    points: [
      '42 天复查清单，恶露 / 情绪 / 体征分开记',
      '月子餐全期计划与采购清单：今天吃什么、明天买什么，翻一屏',
      '月嫂分工与面试题库：服务范围先讲清，后面少扯皮',
    ],
  },
  {
    key: 'newborn',
    icon: 'baby',
    name: '新生儿',
    when: '0 → 6 个月',
    points: [
      '喂养计时左右分开记，夜里的那一次不用凭记忆补',
      '尿便、体重、黄疸走势，脐部 / 洗澡 / 抚触分步卡',
      '夜班交班小结：一句话说清「昨晚喂了几回」',
      '就医红线按症状分级，不是笼统的「及时就医」',
    ],
  },
  {
    key: 'baby',
    icon: 'scale',
    name: '婴儿',
    when: '6 个月 → 3 岁',
    points: [
      '生长趋势：单次数字没意义，趋势才有，按 WHO 曲线对照',
      '发育标志逐月自查，辅食进阶按阶段给量和禁忌',
      '疫苗排期带接种后观察要点',
    ],
  },
  {
    key: 'cross',
    icon: 'users',
    name: '贯穿全程',
    when: '两个人一起用',
    points: [
      '双亲协作：两个人看同一份记录，谁记的会署名',
      '撤销与回收站：删错了 30 天内能拿回来',
      '数据优先存本机，注册后可在自己的服务端同步；不经第三方',
      '读完还能讲故事：胎教故事与有声绘本按孕周推',
    ],
  },
];

const SHOTS: { src: string; cap: string }[] = [
  { src: 'tour/01-home.webp', cap: '首页按阶段换：孕晚期先看产检与待产包' },
  { src: 'tour/02-timeline.webp', cap: '产检时间轴：已约、已做、逾期一眼分开' },
  { src: 'tour/03-meal.webp', cap: '月子餐：今天吃什么，明天买什么' },
  { src: 'tour/04-feed.webp', cap: '喂养计时：左右分开，夜里不用靠回忆' },
];

export function Tour({ go }: { go: (p: string) => void }) {
  const s = useApp();
  const guest = s.phase === 'anon';
  /* 本机有没有档案，决定第二个按钮给什么：
     有档案的游客点「继续浏览」是真的能翻到东西；没档案的游客点进去只有空页面，
     那还不如直接把「我有账号」摆在前面 —— 按钮不能承诺一个到不了的地方。 */
  const hasData = s.ready && hasProfile(s.profile);

  return (
    <div className="page page--tour">
      <div className="tour-hero">
        <BrandMark scope={brandFor(s)} className="tour-hero__mark" />
        <BrandName scope={brandFor(s)} className="tour-hero__title" />
        <div className="tour-hero__lead">从产检到宝宝第一年，该记的都在一处。</div>
        <div className="tour-hero__sub">
          孕期时间轴、产检数值、报告单、花费账；产后月子餐与交底；新生儿喂养与红线；婴儿生长与辅食。
          一个人记也行，两个人一起记更好。
        </div>
        <div className="tour-hero__acts">
          {guest ? (
            <>
              <button className="btn btn--primary" type="button" onClick={() => go('/login')} data-tour-cta="login">
                <Icon name="key" size={17} /> 用邀请码注册
              </button>
              <button className="btn btn--ghost" type="button" onClick={() => go('/login')} data-tour-cta="browse">
                {hasData ? '我有账号，去登录' : '我有账号'}
              </button>
              {/* 下面那句「不登录也能记，只是存在这台设备」如果没有对应入口，就是一句空头承诺。
                  这一条直接切本机模式（nd_mode=local），建档之后就能真的开始记。 */}
              <button className="btn btn--ghost" type="button" onClick={() => void useOfflineMode()} data-tour-cta="local">
                {hasData ? '接着用本机记录' : '先不登录，直接开始用'}
              </button>
            </>
          ) : (
            <button className="btn btn--primary" type="button" onClick={() => go('/')}>
              <Icon name="home" size={17} /> 回到首页
            </button>
          )}
        </div>
        {guest ? (
          <div className="tour-hero__note">
            <Icon name="info" size={14} />
            <span>不登录也能看完这一页。能记的东西会存进这台设备；登录后才能同步给另一台手机。</span>
          </div>
        ) : null}
      </div>

      <div className="section">
        <div className="tour-h">六个阶段，一份记录</div>
        <div className="tour-h__sub">下面写的都是页面上真有的功能，没有「即将上线」。</div>
        <div className="tour-grid">
          {STAGES.map(function (st) {
            return (
              <div className="tourcard" key={st.key} data-tour-stage={st.key}>
                <div className="tourcard__head">
                  <span className="tourcard__icon">
                    <Icon name={st.icon} size={19} />
                  </span>
                  <span className="tourcard__name">{st.name}</span>
                  <span className="tourcard__when">{st.when}</span>
                </div>
                {st.fresh ? (
                  <div className="tourcard__fresh">
                    <Icon name="wallet" size={13} /> {st.fresh}
                  </div>
                ) : null}
                <ul className="tourcard__list">
                  {st.points.map(function (p) {
                    return (
                      <li key={p}>
                        <span className="tourcard__dot" />
                        <span>{p}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <div className="tour-h">看几眼界面</div>
        <div className="tour-shots">
          {SHOTS.map(function (sh) {
            return (
              <figure className="tourshot" key={sh.src}>
                <img src={sh.src} alt={sh.cap} loading="lazy" width={390} height={844} />
                <figcaption>{sh.cap}</figcaption>
              </figure>
            );
          })}
        </div>
      </div>

      <div className="section">
        <div className="tour-h">三条边界，先说清楚</div>
        <div className="tour-limits">
          <div className="tourlimit">
            <span className="tourlimit__icon tourlimit__icon--danger">
              <Icon name="alert" size={17} />
            </span>
            <span>
              <strong>不做医疗建议</strong>
              <span className="small muted">只做记录与科普，标了出处；任何异常以面诊为准。</span>
            </span>
          </div>
          <div className="tourlimit">
            <span className="tourlimit__icon">
              <Icon name="shieldCheck" size={17} />
            </span>
            <span>
              <strong>不做带货</strong>
              <span className="small muted">清单里的「别买」是产品的一部分，所以这里不卖东西。</span>
            </span>
          </div>
          <div className="tourlimit">
            <span className="tourlimit__icon">
              <Icon name="server" size={17} />
            </span>
            <span>
              <strong>不放广告，也不卖你的数据</strong>
              <span className="small muted">
                记录默认只存在这台手机；只有你自己开云盘备份，归档才会传到你自己的云盘。没有第三方统计。
              </span>
            </span>
          </div>
        </div>
      </div>

      <div className="section">
        <div className="tour-h">现在就开始</div>
        <div className="card tour-cta">
          {guest ? (
            <>
              <div className="tour-cta__title">注册要一个 8 位邀请码</div>
              <div className="small muted mt1">
                邀请码由已经在用的家人发放，一人一码。拿到后在这里注册，两个人会看到同一份记录。
              </div>
              <div className="btnrow mt3">
                <button className="btn btn--primary" type="button" onClick={() => go('/login')}>
                  <Icon name="key" size={17} /> 我有邀请码
                </button>
                <button className="btn btn--ghost" type="button" onClick={() => go('/login')}>
                  我有账号，直接登录
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="tour-cta__title">你已经在用了</div>
              <div className="small muted mt1">这一页给想了解的人看；想推荐给朋友，把这个链接发过去就行。</div>
              <div className="btnrow mt3">
                <button className="btn btn--primary" type="button" onClick={() => go('/')}>
                  回到首页
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* 开源地址放在这一页的最后一格：这一页整体讲的是「边界与透明」，
          代码能不能自己看、自己部署，正是同一件事的收尾 ——
          放在注册按钮下面，是访客真会看的位置。 */}
      {REPO_URL ? (
        <p className="tour-src" data-tour-repo="1">
          这个工具是开源的（MIT）：{' '}
          <a href={REPO_URL} target="_blank" rel="noreferrer noopener">
            代码在 {repoShort(REPO_URL)}
          </a>
          。可以照着自己部署一份，记录仍然只存在你自己的机器上。
        </p>
      ) : null}
    </div>
  );
}
