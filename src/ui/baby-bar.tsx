import { activeBabyOf, setActiveBaby, useApp } from '../data/store';
import { Icon } from './icons';
import { toast } from './toast';

/**
 * 多宝宝常驻切换条：只在家里有 2 个以上宝宝时出现，挂在每个页面最上方。
 *
 * 为什么常驻：两个孩子轮流吃睡，动笔前第一件事是确认「现在记的是谁」——
 * 原来只能去「我的 › 宝宝档案」里切，喂到一半切回来就找不到入口。
 * 条上每个宝宝一个胶囊，点一下就切，不用先开弹层：
 *  - 当前宝宝高亮并带 aria-pressed；点自己直接返回（不写库、不推服务端）；
 *  - 点另一个宝宝调 setActiveBaby（写 profile.activeBabyId + 推服务端），
 *    提示「已切到「妹妹」」，各页读数随即换成那个孩子的；
 *  - 游客态不出现；只读成员（viewer）仍会出现，但点击由数据层 blockWrite 挡下，
 *    和「我的」里的切换按钮口径一致。
 */
export function BabyBar() {
  const s = useApp();
  if (s.phase === 'loading' || s.phase === 'anon' || !s.ready) return null;
  const babies = s.profile.babies || [];
  if (babies.length <= 1) return null;
  const active = activeBabyOf(s.profile);
  const activeId = active ? active.id : babies[0].id;

  function pick(id: string, name: string) {
    if (id === activeId) return;
    void setActiveBaby(id);
    toast('已切到「' + name + '」');
  }

  return (
    <div className="babybar" data-babybar="1" role="group" aria-label="正在记录的宝宝">
      <span className="babybar__label">
        <Icon name="baby" size={15} />
        <span>记录对象</span>
      </span>
      <div className="babybar__list">
        {babies.map(function (b) {
          const on = b.id === activeId;
          return (
            <button
              key={b.id}
              type="button"
              className={'babybar__chip' + (on ? ' babybar__chip--on' : '')}
              data-babybar-id={b.id}
              data-babybar-on={on ? '1' : '0'}
              aria-pressed={on}
              onClick={() => pick(b.id, b.name)}
            >
              <span className="babybar__name">{b.name}</span>
              {on ? <Icon name="check" size={13} /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
