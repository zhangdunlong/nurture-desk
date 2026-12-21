import { useState } from 'react';
import { doneNodeIds, useApp } from '../data/store';
import { roadmapOf } from '../lib/derive';
import { FeeForm, FeeTab } from './Fee';
import { Disclaimer } from '../ui/components';
import { Icon } from '../ui/icons';
import type { FeeRec } from '../lib/fee';

/**
 * 独立的花费入口（#/fee）：把原本藏在「记录页第 5 个 tab」里的花费记账提到首页与路由层。
 * 统计所有花费（产检节点 + 不关联任何节点的支出），也能直接记一笔；
 * 特殊情况（急诊、住院押金、院外购药）在表单里「关联产检节点」选「不关联」、类别选「住院押金 / 药品耗材 / 其他」。
 */
export function FeePage({ go: _go }: { go: (path: string) => void }) {
  const s = useApp();
  const nodes = roadmapOf(s.profile, s.today, doneNodeIds());
  const [feeEdit, setFeeEdit] = useState<{ rec: FeeRec | null; nodeId: string } | null>(null);

  return (
    <div className="page page--fee" data-page="fee">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">所有花费汇总 · 产检 / 急诊 / 住院 / 院外购药都能记</div>
          <h1 className="topbar__title">花费记账</h1>
        </div>
        <div className="topbar__actions">
          <button
            className="btn btn--primary btn--sm"
            type="button"
            data-fee-page-add="1"
            onClick={() => setFeeEdit({ rec: null, nodeId: '' })}
          >
            <Icon name="plus" size={16} /> 记一笔
          </button>
        </div>
      </div>
      <div className="note fee-page__tip" data-fee-tip="1">
        <Icon name="wallet" />
        <span>
          特殊情况（急诊、住院押金、院外买药等）不挂产检节点也能记：在「关联产检节点」里选「不关联」，类别选「住院押金 / 药品耗材 / 其他」，日期记花出去的那天。
        </span>
      </div>
      <FeeTab
        nodes={nodes}
        title="全部花费"
        sub="产检、急诊、住院、院外购药……所有花出去的钱都记在这里，一年到头算清一笔账"
        totalLabel="总花费"
        onOpen={(rec, nodeId) => setFeeEdit({ rec: rec, nodeId: nodeId })}
      />
      <FeeForm
        key={feeEdit ? (feeEdit.rec ? feeEdit.rec.id : 'new-' + feeEdit.nodeId) : 'closed'}
        open={!!feeEdit}
        rec={feeEdit ? feeEdit.rec : null}
        presetNode={feeEdit ? feeEdit.nodeId : ''}
        nodes={nodes}
        onClose={() => setFeeEdit(null)}
      />
      <Disclaimer />
    </div>
  );
}
