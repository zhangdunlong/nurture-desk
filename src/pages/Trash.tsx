import { useState } from 'react';
import { purgeEvent, purgeTrash, restoreEvent, useApp } from '../data/store';
import { Disclaimer, Sheet, UndoBtn } from '../ui/components';
import { Icon } from '../ui/icons';
import { eventTitle } from '../lib/eventTitle';
import { TRASH_DAYS, TRASH_HIDDEN_TYPES, deletedDaysAgo, recentTrash } from '../lib/trash';
import { fmtCN, hhmmOf, ymdOf } from '../lib/date';

/**
 * 回收站：撤销的撤销。
 *
 * 撤销本身就够危险了——一个 36px 的小按钮点两下，一条记录就没了。留一个能翻回去的
 * 地方，才敢在时间轴、体征、用药、胎动宫缩四处都放这个按钮。删除一直是软删（只打
 * `deletedAt`），所以这里要做的只是「把已经在库里的东西列出来」。
 *
 * 另一头是「永久删除」：软删攒着不清理，库会越来越大，而且真敏感的记录一直躺在里面。
 * 那是个不可逆动作，所以和撤销一样要点两下，而且只在回收站里给入口——不会有人
 * 在时间轴上一边记一边误触。
 *
 * 故事收藏 / 已读不进列表（`TRASH_HIDDEN_TYPES`）：那是标记不是记录。
 */
/** 一屏最多列这么多：30 天里删了 80 条时，列表本身就成了负担 */
const MAX_ROWS = 30;

export function TrashSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useApp();
  /* 用 realToday 而不是 today：预览未来日期时，「今天」是假的，
     按假日期算「删了几天」会全部变成 0 天前。 */
  const rows = recentTrash(s.trash, s.realToday)
    .filter(function (e) {
      return TRASH_HIDDEN_TYPES.indexOf(e.type) < 0;
    })
    .slice(0, MAX_ROWS);
  const [askAll, setAskAll] = useState(false);
  const [cleared, setCleared] = useState(0);

  async function clearAll() {
    const ids = rows.map(function (e) {
      return e.id;
    });
    const n = await purgeTrash(ids);
    setAskAll(false);
    setCleared(n);
  }

  return (
    <Sheet open={open} title="回收站" onClose={onClose}>
      <div className="stack">
        <div className="small muted">
          撤销掉的记录都在这儿，{TRASH_DAYS} 天内可以恢复。恢复后仍落在原来的日期上。
        </div>
        <div className="card card--flush" data-trash-list="1">
          {rows.length ? (
            rows.map(function (e) {
              const days = deletedDaysAgo(e, s.realToday);
              const name = eventTitle(e);
              return (
                <div className="row" key={e.id} data-trash-row="1">
                  <span className="row__icon">
                    <Icon name="trash" size={18} />
                  </span>
                  <span className="row__body">
                    <span className="row__title">{name}</span>
                    <span className="row__sub">
                      {days === 0 ? '今天删的' : days + ' 天前删的'} · 原记录 {fmtCN(ymdOf(e.at))}
                      {hhmmOf(e.at) ? ' ' + hhmmOf(e.at) : ''}
                    </span>
                  </span>
                  <span className="row__trail">
                    <button
                      className="undo undo--restore"
                      type="button"
                      aria-label={'恢复：' + name}
                      onClick={function () {
                        void restoreEvent(e.id);
                      }}
                    >
                      恢复
                    </button>
                    {/* 「彻底删」不叫「删除」：这一行里已经有「恢复」，
                        两个词都带「删」会让人以为是同一个动作的另一半 */}
                    <UndoBtn
                      label={name + '（永久删除，不可恢复）'}
                      text="彻底删"
                      confirmText="确认删"
                      onUndo={function () {
                        void purgeEvent(e.id);
                      }}
                    />
                  </span>
                </div>
              );
            })
          ) : (
            <div className="empty">
              {cleared ? '已永久删除 ' + cleared + ' 条，回收站空了。' : '没有可恢复的记录。'}
            </div>
          )}
        </div>
        {rows.length ? (
          <button
            className={'btn btn--block ' + (askAll ? 'btn--danger' : 'btn--ghost')}
            type="button"
            data-trash-clear="1"
            onClick={function () {
              if (askAll) void clearAll();
              else setAskAll(true);
            }}
          >
            {askAll ? '确认永久删除这 ' + rows.length + ' 条' : '清空回收站'}
          </button>
        ) : null}
        <div className="small muted">
          超过 {TRASH_DAYS} 天的记录不再列出，但它们仍留在库里用于多设备同步，不会被立刻抹掉。
          「彻底删」是例外：删掉之后服务器上那条也会一起消失，别的设备不会再把它拉回来。
        </div>
        <Disclaimer />
      </div>
    </Sheet>
  );
}
