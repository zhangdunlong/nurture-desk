/**
 * 语音「识别完 → 自动记录 → 自动跳转」的两条判定，抽成纯函数方便单测：
 *
 *  1. canAutoCommit：识别结果回来后能不能直接保存。至少解析出一条，且没有任何一条
 *     需要人工补全（例如「拉了便便」没说颜色、「当前阶段用不到这一条」）。只要有一行
 *     需要人确认，就停在面板里把预览与原因摆出来，不替用户猜。
 *  2. pathAfterVoiceSave：保存收尾后跳到哪。有真正落库的记录 → 时间轴（刚记的都在最上面，
 *     一眼能核对）；只开始了计时、还没落库 → 首页（计时条与继续/结束入口在首页）。
 */
export interface FlowRowLike {
  /** 非空表示这一行需要人工处理，不能直接保存 */
  blocked?: string;
}

export function canAutoCommit(rows: FlowRowLike[]): boolean {
  if (!rows || !rows.length) return false;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i] && rows[i].blocked) return false;
  }
  return true;
}

export function pathAfterVoiceSave(savedAny: boolean): string {
  return savedAny ? '/timeline' : '/';
}
