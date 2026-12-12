/**
 * 复制到剪贴板。
 *
 * 先走同步的 execCommand：它在本机 WebView 83 和桌面 Chrome 都能用，
 * 而且不经过 await，不会把「用户手势」消耗掉（先 await 一次失败的
 * clipboard 调用再复制，部分环境会直接返回 false）。
 * 失败再退回 clipboard API —— 有些内置浏览器反而禁用了 execCommand。
 *
 * 抽成公共函数：分享面板与「数据从哪来」弹层都要复制，两份实现容易各自跑偏。
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', 'readonly');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (e) {
    ok = false;
  }
  document.body.removeChild(ta);
  if (ok) return true;
  const nav = navigator as Navigator & { clipboard?: { writeText?: (t: string) => Promise<void> } };
  if (nav.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(text);
      return true;
    } catch (e) {
      return false;
    }
  }
  return false;
}
