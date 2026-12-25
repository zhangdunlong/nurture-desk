import { useEffect, useSyncExternalStore } from 'react';
import { Sheet } from './components';
import { Icon } from './icons';
import {
  APP_VERSION,
  appShell,
  autoCheckUpdate,
  checkForUpdate,
  closeUpdateSheet,
  dismissUpdateBar,
  getUpdateState,
  openUpdateSheet,
  resumePendingUpdate,
  startUpdate,
  subscribeUpdate,
} from '../data/app-update';
import type { UpdateState } from '../data/app-update';

/**
 * 应用内更新的界面部分：
 *   - AppUpdateHost：挂在 App 根上，负责自动检查（启动后一次 + 回前台时，带节流）
 *     和「从安装权限页回来自动继续下载」；
 *   - AppUpdateBar：发现新版本时底部一条提示（可「先不更新」，同一版本不再出现）；
 *   - AppUpdateSheet：版本信息、更新说明、执行按钮；
 *   - useAppUpdate()：「我的」页「检查更新」那一行订阅同一份状态。
 *
 * 逻辑全部在 src/data/app-update.ts，这里只管画。
 */

export function useAppUpdate(): UpdateState {
  return useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState);
}

export function AppUpdateHost() {
  useEffect(function () {
    if (appShell() === 'web') return;
    let cancelled = false;
    // Activity 可能被系统重建：挂载后先看有没有上次没走完的待装任务
    resumePendingUpdate().catch(function () {});
    // 首屏渲染完再查：别和首屏的数据请求抢带宽
    const timer = window.setTimeout(function () {
      if (!cancelled) autoCheckUpdate().catch(function () {});
    }, 1800);
    function onVisible() {
      if (document.visibilityState !== 'visible') return;
      autoCheckUpdate().catch(function () {});
      resumePendingUpdate().catch(function () {});
    }
    document.addEventListener('visibilitychange', onVisible);
    return function () {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return (
    <>
      <AppUpdateBar />
      <AppUpdateSheet />
    </>
  );
}

export function AppUpdateBar() {
  const st = useAppUpdate();
  const info = st.info;
  if (st.status !== 'available' || !info) return null;
  if (st.dismissed === info.latest) return null;
  return (
    <div className="appupdate-bar" role="status" data-app-update-bar="1">
      <button className="appupdate-bar__go" type="button" data-app-update-open="1" onClick={openUpdateSheet}>
        发现新版本 v{info.latest}（当前 v{APP_VERSION}），点这里查看
      </button>
      <button
        className="appupdate-bar__x"
        type="button"
        aria-label="先不更新"
        data-app-update-dismiss="1"
        onClick={dismissUpdateBar}
      >
        ×
      </button>
    </div>
  );
}

export function AppUpdateSheet() {
  const st = useAppUpdate();
  const info = st.info;
  const shell = appShell();
  if (!st.sheetOpen) return null;

  const available = st.status === 'available' && !!info;
  const busy = st.action === 'working' || st.action === 'installing';
  const goLabel =
    st.action === 'working'
      ? '正在准备…'
      : st.action === 'need_permission'
        ? '已打开权限设置，允许后返回'
        : st.action === 'installing'
          ? shell === 'android'
            ? '正在下载新版本…'
            : '已打开下载页面'
          : st.action === 'opened'
            ? '重新打开下载页面'
            : shell === 'desktop'
              ? '前往下载新版本'
              : '立即下载并安装';

  return (
    <Sheet open={true} title={available ? '发现新版本' : '检查更新'} onClose={closeUpdateSheet}>
      <div className="stack" data-app-update-sheet="1">
        {st.status === 'checking' ? (
          <div className="note">
            <Icon name="clock" />
            <span>正在检查新版本…</span>
          </div>
        ) : null}
        {st.status === 'error' ? (
          <div className="note note--danger">
            <Icon name="alert" />
            <span>检查更新失败：{st.error || '请稍后再试'}</span>
          </div>
        ) : null}
        {st.status === 'unsupported' ? (
          <div className="note">
            <Icon name="info" />
            <span>{st.error || '当前运行方式不支持应用内检查更新。'}</span>
          </div>
        ) : null}
        {st.status === 'latest' ? (
          <div className="note">
            <Icon name="check" />
            <span>已是最新版本 v{APP_VERSION}。</span>
          </div>
        ) : null}

        {available && info ? (
          <>
            <div className="appupdate-head">
              <span className="appupdate-ver">v{info.latest}</span>
              <span className="appupdate-sub">
                当前 v{APP_VERSION}
                {info.publishedAt ? ' · 发布于 ' + info.publishedAt.slice(0, 10) : ''}
              </span>
            </div>
            {info.notes ? <pre className="appupdate-notes">{info.notes}</pre> : null}
            <button
              className="btn btn--primary btn--block"
              type="button"
              data-app-update-go="1"
              disabled={busy}
              onClick={function () {
                startUpdate().catch(function () {});
              }}
            >
              {goLabel}
            </button>
          </>
        ) : null}

        {st.actionMsg ? (
          <div className={'note' + (st.action === 'need_permission' ? ' note--warn' : '')}>
            <Icon name={st.action === 'need_permission' ? 'alert' : 'info'} />
            <span data-app-update-msg="1">{st.actionMsg}</span>
          </div>
        ) : null}

        {st.status === 'error' ? (
          <button
            className="btn btn--block"
            type="button"
            data-app-update-retry="1"
            onClick={function () {
              checkForUpdate(true).catch(function () {});
            }}
          >
            重试
          </button>
        ) : null}

        {st.status !== 'checking' ? (
          <button className="btn btn--block" type="button" data-app-update-close="1" onClick={closeUpdateSheet}>
            {available ? '稍后再说' : '关闭'}
          </button>
        ) : null}
      </div>
    </Sheet>
  );
}
