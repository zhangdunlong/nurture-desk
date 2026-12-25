import { useState } from 'react';
import { lanes, mobileServer, setMobileServer } from '../data/api';
import { Sheet } from './components';
import { Icon } from './icons';

/**
 * 手机端的「服务器设置」。
 *
 * 手机上默认用打包进 APK 的内置线路（直连 + 隧道，和网页版同一张表）；
 * 自建服务端的用户在这里填自己的地址，填完刷新页面即可。留空恢复内置线路。
 * 只在手机壳里渲染（见 Me.tsx 的 isMobileShell 判断）。
 */
export function MobileServerSheet({ onClose }: { onClose: () => void }) {
  const cur = mobileServer();
  const [val, setVal] = useState(cur);
  const [err, setErr] = useState('');
  const builtin = lanes().filter(function (l) {
    return l.kind !== 'custom';
  });

  function apply(next: string) {
    const r = setMobileServer(next);
    if (!r.ok) {
      setErr(r.error);
      return;
    }
    window.location.reload();
  }

  return (
    <Sheet open={true} title="服务器设置" onClose={onClose}>
      <div className="stack">
        <div className="note">
          <Icon name="info" />
          <span>
            {cur
              ? '当前使用自定义服务器。'
              : builtin.length
                ? '当前使用内置线路：' + builtin.map(function (l) { return l.label; }).join('、') + '。'
                : '当前没有可用服务器，仅本机使用。'}
            填自建服务端地址（http:// 或 https://）可改用你自己的服务端；留空恢复内置线路。
          </span>
        </div>
        <label className="field">
          <span className="field__label">服务器地址</span>
          <input
            className="input"
            type="url"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://your-server.example.com"
            value={val}
            onChange={(e) => {
              setVal(e.target.value);
              setErr('');
            }}
            data-mobile-server-input="1"
          />
        </label>
        {err ? (
          <div className="note note--danger">
            <Icon name="alert" />
            <span>{err}</span>
          </div>
        ) : null}
        <button
          className="btn btn--primary btn--block"
          type="button"
          data-mobile-server-save="1"
          onClick={() => apply(val)}
        >
          保存并重新连接
        </button>
        <button
          className="btn btn--block"
          type="button"
          data-mobile-server-clear="1"
          onClick={() => apply('')}
        >
          {builtin.length ? '恢复内置线路' : '仅本机使用（清除自定义服务器）'}
        </button>
      </div>
    </Sheet>
  );
}
