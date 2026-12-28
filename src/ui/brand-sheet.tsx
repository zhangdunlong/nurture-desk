/**
 * 「名称与图标」设置弹层：自定义侧栏 / 登录页 / 介绍页 / 浏览器标题里的
 * 「暖橙育儿台」名称与「育」字图标，带实时预览与恢复默认。
 *
 * 名称即时应用（输入后点「应用名称」或回车），上限 12 字；图标选图后自动中心裁成
 * 方形、压成 256px JPEG 再保存（见 lib/brand/image.ts）；清空名称 = 回默认名。
 * 只存这台设备、按账号各记各的（store.setBrand / resetBrand，不推云端）。
 */
import { useEffect, useState, type ChangeEvent } from 'react';
import { brandFor, resetBrand, setBrand, useApp } from '../data/store';
import {
  BRAND_DEFAULT_NAME,
  BRAND_NAME_MAX,
  brandNameError,
  brandSummary,
  cleanBrandName,
  resolveBrand,
} from '../lib/brand/core';
import { fileToBrandDataUrl } from '../lib/brand/image';
import {
  APP_ICONS,
  appIconAvailable,
  appIconName,
  cachedAppIcon,
  cachedCustomIcon,
  getAppIcon,
  normalizeAppIconId,
  pinCustomIcon,
  saveCachedCustomIcon,
  setAppIcon,
  type AppIconId,
} from '../data/app-icon';
import { AppIconArt } from './app-icon-art';
import { BrandMark, BrandName } from './brand';
import { Sheet } from './components';
import { Icon } from './icons';
import { toast } from './toast';

export function BrandSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useApp();
  const scope = brandFor(s);
  const r = resolveBrand(scope);

  /* 草稿：空串表示用默认名「暖橙育儿台」 */
  const [nameDraft, setNameDraft] = useState('');
  const [nameErr, setNameErr] = useState('');
  const [imgErr, setImgErr] = useState('');
  const [busy, setBusy] = useState(false);

  /* 手机桌面图标（仅 Android 壳）：当前样式、切换中、错误提示 */
  const iconNative = appIconAvailable();
  const [deskIcon, setDeskIcon] = useState<AppIconId>('default');
  const [iconBusy, setIconBusy] = useState(false);
  const [iconErr, setIconErr] = useState('');
  /* 自定义图片图标：选好的图（data URL）、处理中、错误提示 */
  const [customArt, setCustomArt] = useState('');
  const [customBusy, setCustomBusy] = useState(false);
  const [customErr, setCustomErr] = useState('');

  useEffect(
    function () {
      if (!open) return;
      setNameDraft(scope.name || '');
      setNameErr('');
      setImgErr('');
      setBusy(false);
      setIconBusy(false);
      setIconErr('');
      setCustomArt(cachedCustomIcon());
      setCustomBusy(false);
      setCustomErr('');
    },
    [open]
  );

  async function onPickCustomFile(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const f = input.files && input.files[0];
    input.value = '';
    if (!f) return;
    setCustomErr('');
    setCustomBusy(true);
    try {
      const url = await fileToBrandDataUrl(f);
      setCustomArt(url);
    } catch (err) {
      setCustomErr(err instanceof Error ? err.message : '这张图处理不了，换一张试试。');
    }
    setCustomBusy(false);
  }

  async function addCustomToDesk() {
    if (!iconNative || !customArt || customBusy) return;
    setCustomErr('');
    setCustomBusy(true);
    const res = await pinCustomIcon(customArt);
    setCustomBusy(false);
    if (res.ok) toast('已发给桌面，在系统弹窗里点「添加」就会出现在桌面上（原图标保留）');
    else setCustomErr(res.error || '添加没有成功，请稍后再试。');
  }

  function clearCustomArt() {
    if (customBusy) return;
    setCustomErr('');
    setCustomArt('');
    saveCachedCustomIcon('');
  }

  /* 每次打开弹层都向原生核对一次当前桌面图标（系统里生效的那个 alias 为准） */
  useEffect(
    function () {
      if (!open || !iconNative) return;
      let cancelled = false;
      /* 先用本地缓存垫着（避免每次都闪回默认套），再以原生返回的系统状态为准 */
      setDeskIcon(normalizeAppIconId(cachedAppIcon()));
      getAppIcon().then(function (id) {
        if (!cancelled) setDeskIcon(normalizeAppIconId(id));
      });
      return function () {
        cancelled = true;
      };
    },
    [open, iconNative]
  );

  async function chooseDeskIcon(id: AppIconId) {
    if (!iconNative || iconBusy) return;
    if (id === deskIcon) {
      /* 点当前这套：重新核对一次系统状态，不重复调切换 */
      const cur = await getAppIcon();
      setDeskIcon(normalizeAppIconId(cur));
      return;
    }
    setIconErr('');
    setIconBusy(true);
    const res = await setAppIcon(id);
    setIconBusy(false);
    if (res.ok && res.current === id) {
      setDeskIcon(res.current);
      toast('桌面图标已换成「' + appIconName(res.current) + '」，回桌面看看（个别桌面要等几秒才刷新）');
    } else if (res.ok) {
      setDeskIcon(res.current);
    } else {
      setIconErr(res.error || '切换没有成功，请稍后再试。');
    }
  }

  /* 预览跟随输入框里的草稿（含还没点「应用」的）：名字空着就显示默认名 */
  const liveScope = { name: cleanBrandName(nameDraft), image: r.image };
  const nameCount = Array.from(cleanBrandName(nameDraft)).length;

  async function applyName() {
    const err = brandNameError(nameDraft);
    if (err) {
      setNameErr(err);
      return;
    }
    const cleaned = cleanBrandName(nameDraft);
    setNameErr('');
    if (!cleaned || cleaned === BRAND_DEFAULT_NAME) {
      const ok = await setBrand({ name: '' });
      if (!ok) {
        setNameErr('这次没保存上：登录后才能改名称与图标。');
        return;
      }
      setNameDraft('');
      toast(cleaned === BRAND_DEFAULT_NAME ? '名称就是默认的「' + BRAND_DEFAULT_NAME + '」' : '已恢复默认名称「' + BRAND_DEFAULT_NAME + '」');
      return;
    }
    const ok = await setBrand({ name: cleaned });
    if (!ok) {
      setNameErr('这次没保存上：登录后才能改名称与图标。');
      return;
    }
    setNameDraft(cleaned);
    toast('名称已改成「' + cleaned + '」');
  }

  async function onPickFile(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const f = input.files && input.files[0];
    /* 清掉 value：同一张图改坏了再选一次也要触发 change */
    input.value = '';
    if (!f) return;
    setImgErr('');
    setBusy(true);
    try {
      const url = await fileToBrandDataUrl(f);
      const ok = await setBrand({ image: url });
      if (ok) toast('图标已换上（已裁成方形，只存本机）');
      else setImgErr('这次没保存上：登录后才能改名称与图标。');
    } catch (err) {
      setImgErr(err instanceof Error ? err.message : '这张图处理不了，换一张试试。');
    }
    setBusy(false);
  }

  async function removeIcon() {
    const ok = await setBrand({ image: '' });
    if (ok) {
      setImgErr('');
      toast('已恢复「育」字图标');
    }
  }

  async function doReset() {
    if (!r.hasCustom) {
      toast('现在就是默认名称与图标');
      return;
    }
    const ok = await resetBrand();
    if (!ok) return;
    setNameDraft('');
    setNameErr('');
    setImgErr('');
    toast('已恢复默认名称与图标');
  }

  return (
    <Sheet open={open} title="名称与图标" onClose={onClose} tall>
      <div className="brand-set" data-brand-sheet="1">
        <div className="brand-set__cap">实时预览（输入的名字不用点应用也会先显示）</div>
        <div className="brand-preview" data-brand-preview="1">
          <div className="brand-preview__row">
            <BrandMark scope={liveScope} className="brand-preview__mark" />
            <div className="brand-preview__text">
              <BrandName scope={liveScope} className="brand-preview__name" />
              <div className="brand-preview__tag">电脑端侧栏 · 孕期 · 0–3 岁</div>
            </div>
          </div>
          <div className="brand-preview__sub">
            <div className="brand-preview__row">
              <BrandMark scope={liveScope} className="brand-preview__mark brand-preview__mark--login" />
              <div className="brand-preview__text">
                <BrandName scope={liveScope} className="brand-preview__name" />
                <div className="brand-preview__tag">登录页 / 介绍页 / 建档页同一套</div>
              </div>
            </div>
          </div>
        </div>

        <div className="brand-set__block">
          <div className="brand-set__head">
            <label className="brand-set__title" htmlFor="brand-name-input">
              名称
            </label>
            <span className="brand-set__now" data-brand-name-now="1">
              {scope.name ? '自定义「' + r.name + '」' : '默认「' + BRAND_DEFAULT_NAME + '」'}
            </span>
          </div>
          <div className="brand-name__row">
            <input
              id="brand-name-input"
              type="text"
              className="input brand-name__input"
              data-brand-name-input="1"
              aria-label="自定义名称"
              value={nameDraft}
              maxLength={BRAND_NAME_MAX * 2}
              spellCheck={false}
              placeholder={BRAND_DEFAULT_NAME}
              onChange={function (e) {
                setNameDraft(e.target.value);
                setNameErr('');
              }}
              onKeyDown={function (e) {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void applyName();
                }
              }}
            />
            <button
              type="button"
              className="btn brand-name__apply"
              data-brand-name-apply="1"
              disabled={busy}
              onClick={function () {
                void applyName();
              }}
            >
              应用名称
            </button>
          </div>
          {nameErr ? (
            <div className="small fbad" role="alert" data-brand-name-err="1">
              {nameErr}
            </div>
          ) : (
            <span className="field__help" data-brand-name-help="1">
              最多 {BRAND_NAME_MAX} 个字（现在 {nameCount} 个）；留空、清空或填「{BRAND_DEFAULT_NAME}」就是默认名。
            </span>
          )}
        </div>

        <div className="brand-set__block">
          <div className="brand-set__head">
            <span className="brand-set__title">图标（应用内）</span>
            <span className="brand-set__now" data-brand-img-now="1">
              {r.image ? '自定义图片' : '默认「育」'}
            </span>
          </div>
          <div className="brand-icon">
            {r.image ? (
              <div className="brand-icon__thumb">
                <img src={r.image} alt="当前图标" data-brand-img-preview="1" />
              </div>
            ) : (
              <div className="brand-icon__thumb" data-brand-img-preview="1">
                育
              </div>
            )}
            <div className="brand-icon__acts">
              <span className={'btn brand-pick' + (busy ? ' brand-pick--busy' : '')}>
                <Icon name="camera" size={16} />
                <span className="brand-pick__text">{busy ? '正在裁切压缩…' : r.image ? '更换图片' : '选择图片'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="brand-file"
                  data-brand-img-input="1"
                  aria-label="选择图标图片"
                  disabled={busy}
                  onChange={onPickFile}
                />
              </span>
              {r.image ? (
                <button
                  type="button"
                  className="btn btn--ghost brand-icon__remove"
                  data-brand-img-remove="1"
                  disabled={busy}
                  onClick={function () {
                    void removeIcon();
                  }}
                >
                  移除图标
                </button>
              ) : null}
            </div>
          </div>
          {imgErr ? (
            <div className="small fbad" role="alert" data-brand-img-err="1">
              {imgErr}
            </div>
          ) : (
            <span className="field__help">
              选图后自动按中心裁成方形（不拉伸），压成 256 像素的 JPG 再保存，透明底会垫白。上方、登录页、介绍页、浏览器标签标题和分享文案一起跟着换；手机桌面上的图标在下方单独换。
            </span>
          )}
        </div>

        {iconNative ? (
          <div className="brand-set__block" data-app-icon-block="1">
            <div className="brand-set__head">
              <span className="brand-set__title">手机桌面图标</span>
              <span className="brand-set__now" data-app-icon-now="1">
                当前「{appIconName(deskIcon)}」
              </span>
            </div>
            <div className="app-icon-grid" data-app-icon-grid="1">
              {APP_ICONS.map(function (it) {
                const on = it.id === deskIcon;
                return (
                  <button
                    key={it.id}
                    type="button"
                    className={'app-icon-opt' + (on ? ' app-icon-opt--on' : '')}
                    data-app-icon-opt={it.id}
                    aria-pressed={on ? 'true' : 'false'}
                    aria-label={'手机桌面图标：' + it.name + '，' + it.hint + (on ? '（当前）' : '')}
                    disabled={iconBusy}
                    onClick={function () {
                      void chooseDeskIcon(it.id);
                    }}
                  >
                    <span className="app-icon-opt__art">
                      <AppIconArt icon={it} />
                    </span>
                    <span className="app-icon-opt__name">{it.name}</span>
                    {on ? (
                      <span className="app-icon-opt__chk">
                        <Icon name="check" size={11} />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <div className="app-icon-custom" data-app-icon-custom="1">
              <div className="brand-set__head">
                <span className="brand-set__title">自定义图片图标</span>
                <span className="brand-set__now" data-app-icon-custom-now="1">
                  {customArt ? '已选好图片' : '未选图'}
                </span>
              </div>
              <div className="app-icon-custom__row">
                {customArt ? (
                  <span className="app-icon-opt__art">
                    <img src={customArt} alt="自定义图标预览" data-app-icon-custom-prev="1" />
                  </span>
                ) : null}
                <span className={'btn brand-pick' + (customBusy ? ' brand-pick--busy' : '')}>
                  <Icon name="camera" size={16} />
                  <span className="brand-pick__text">
                    {customBusy ? '处理中…' : customArt ? '换一张图' : '上传图片'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="brand-file"
                    data-app-icon-custom-input="1"
                    aria-label="上传自定义桌面图标图片"
                    disabled={customBusy}
                    onChange={onPickCustomFile}
                  />
                </span>
                {customArt ? (
                  <button
                    type="button"
                    className="btn btn--primary"
                    data-app-icon-custom-add="1"
                    disabled={customBusy}
                    onClick={function () {
                      void addCustomToDesk();
                    }}
                  >
                    添加到桌面
                  </button>
                ) : null}
                {customArt ? (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    data-app-icon-custom-clear="1"
                    disabled={customBusy}
                    onClick={clearCustomArt}
                  >
                    移除
                  </button>
                ) : null}
              </div>
              {customErr ? (
                <div className="small fbad" role="alert" data-app-icon-custom-err="1">
                  {customErr}
                </div>
              ) : (
                <span className="field__help">
                  选一张照片或插画（自动中心裁成方形、压成 256 像素）。点「添加到桌面」后系统会弹窗确认，确认后桌面上多一个用这张图的「暖橙育儿台」快捷方式，点它进应用。手机系统不允许直接改应用本身的桌面图标，所以原图标会保留；不想要了长按拖走即可。
                </span>
              )}
            </div>
            {iconErr ? (
              <div className="small fbad" role="alert" data-app-icon-err="1">
                {iconErr}
              </div>
            ) : (
              <span className="field__help">
                六款图标各画一件事：暖怀（孕妈侧影，守护）、小脚印（胎动记录）、晚安曲（胎教故事和哄睡）、新芽（一天天长大）、绘本（故事与知识库）、晨光（等待相见）。只影响这台手机的桌面；点一下立刻生效并回到桌面，个别桌面要等几秒或滑回桌面才刷新，图标也可能挪到桌面空位。Android 13 及以上开了「主题图标」时，会按系统配色显示所选图标单色剪影。
              </span>
            )}
          </div>
        ) : null}

        <button
          type="button"
          className="btn btn--ghost btn--block brand-reset"
          data-brand-reset="1"
          onClick={function () {
            void doReset();
          }}
        >
          恢复默认名称与图标
        </button>

        <div className="note">
          <Icon name="info" />
          <span>
            名称与图标只存在这台设备上，不推云端，换设备或家人换账号各用各的（颜色和主题会跟着账号同步）。当前：{brandSummary(scope)}。
          </span>
        </div>
      </div>
    </Sheet>
  );
}
