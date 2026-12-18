/**
 * 「主题与背景」设置弹层：背景色、主色、自定义背景图（遮罩 / 模糊）、恢复默认。
 *
 * 所有改动即时生效（写到 <html> 的 CSS 变量与背景图层，见 lib/theme/apply.ts），
 * 顶部有实时预览；颜色先过对比度校验再落库，不达标的颜色给出具体原因、不保存。
 * 主题跟着账号同步（store.setTheme / resetTheme 会随 /api/state 推给云端，换设备登录自动带上）。
 */
import { useEffect, useState, type ChangeEvent } from 'react';
import { resetTheme, setTheme, themeFor, useApp } from '../data/store';
import {
  ACCENT_PRESETS,
  BG_PRESETS,
  BLUR_MAX,
  SCRIM_MAX,
  accentColorError,
  accentPresetById,
  bgColorError,
  bgPresetById,
  contrastRatio,
  normalizeHex,
  resolveTheme,
  type ThemeScope,
} from '../lib/theme/core';
import { fileToBackgroundDataUrl } from '../lib/theme/image';
import { Sheet } from './components';
import { Icon } from './icons';
import { toast } from './toast';

const FALLBACK_BG = '#eef4fa';
const FALLBACK_ACCENT = '#3d55a5';

function nowLabel(scope: ThemeScope): string {
  const r = resolveTheme(scope);
  const bg = r.bgId === 'custom' ? '自定义 ' + r.bg : (bgPresetById(r.bgId) || BG_PRESETS[0]).label;
  const ac = r.accentId === 'custom' ? '自定义 ' + r.accent : (accentPresetById(r.accentId) || ACCENT_PRESETS[0]).label;
  return bg + ' · ' + ac;
}

export function ThemeSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useApp();
  const scope = themeFor(s);
  const r = resolveTheme(scope);

  const [bgDraft, setBgDraft] = useState(FALLBACK_BG);
  const [acDraft, setAcDraft] = useState(FALLBACK_ACCENT);
  const [bgErr, setBgErr] = useState('');
  const [acErr, setAcErr] = useState('');
  const [imgErr, setImgErr] = useState('');
  const [busy, setBusy] = useState(false);

  /* 每次打开：草稿取当前生效的自定义色（没设过就给个浅色起点），清掉上次的错误提示 */
  useEffect(
    function () {
      if (!open) return;
      setBgDraft(r.bgId === 'custom' ? r.bg : FALLBACK_BG);
      setAcDraft(r.accentId === 'custom' ? r.accent : FALLBACK_ACCENT);
      setBgErr('');
      setAcErr('');
      setImgErr('');
      setBusy(false);
    },
    [open]
  );

  const bgPickerVal = normalizeHex(bgDraft) || FALLBACK_BG;
  const acPickerVal = normalizeHex(acDraft) || FALLBACK_ACCENT;

  async function pickBg(id: string) {
    if (id === r.bgId) return;
    const preset = bgPresetById(id);
    if (!preset) return;
    /* 主色（尤其自定义主色）在别的底色上可能压不住：先校验，别让保存时被静默退回默认主色 */
    const conflict = accentColorError(r.accent, preset.color);
    if (conflict) {
      setBgErr(conflict);
      return;
    }
    setBgErr('');
    const ok = await setTheme({ bg: id });
    if (ok) toast(id === 'default' ? '背景色已恢复暖白' : '背景色已换成「' + preset.label + '」');
  }

  async function applyCustomBg() {
    const err = bgColorError(bgDraft, r.accent);
    if (err) {
      setBgErr(err);
      return;
    }
    const hex = normalizeHex(bgDraft);
    if (!hex) return;
    setBgErr('');
    const ok = await setTheme({ bg: 'custom', bgColor: hex });
    if (ok) toast('背景色已换成 ' + hex);
  }

  async function pickAccent(id: string) {
    if (id === r.accentId) return;
    const preset = accentPresetById(id);
    if (!preset) return;
    const conflict = accentColorError(preset.color, r.bg);
    if (conflict) {
      setAcErr(conflict);
      return;
    }
    setAcErr('');
    const ok = await setTheme({ accent: id });
    if (ok) toast(id === 'default' ? '主色已恢复暖橙' : '主色已换成「' + preset.label + '」');
  }

  async function applyCustomAccent() {
    const err = accentColorError(acDraft, r.bg);
    if (err) {
      setAcErr(err);
      return;
    }
    const hex = normalizeHex(acDraft);
    if (!hex) return;
    setAcErr('');
    const ok = await setTheme({ accent: 'custom', accentColor: hex });
    if (ok) toast('主色已换成 ' + hex);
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
      const url = await fileToBackgroundDataUrl(f);
      const ok = await setTheme({ image: url });
      if (ok) toast('背景图已换上（已压缩，会随账号同步）');
      else setImgErr('这次没保存上：登录后才能改主题。');
    } catch (err) {
      setImgErr(err instanceof Error ? err.message : '这张图处理不了，换一张试试。');
    }
    setBusy(false);
  }

  async function removeImage() {
    const ok = await setTheme({ image: '' });
    if (ok) {
      setImgErr('');
      toast('已移除背景图');
    }
  }

  async function doReset() {
    const ok = await resetTheme();
    if (!ok) return;
    setBgErr('');
    setAcErr('');
    setImgErr('');
    setBgDraft(FALLBACK_BG);
    setAcDraft(FALLBACK_ACCENT);
    toast('已恢复默认主题');
  }

  const scrimPct = r.scrim;
  const blurPx = r.blur;

  return (
    <Sheet open={open} title="主题与背景" onClose={onClose} tall>
      <div className="theme-set" data-theme-sheet="1">
        <div className="theme-set__cap">实时预览</div>
        <div className="theme-preview" data-theme-preview="1" style={{ backgroundColor: r.bg }}>
          {r.image ? (
            <div
              className="theme-preview__img"
              aria-hidden="true"
              style={{
                backgroundImage: 'url("' + r.image + '")',
                filter: 'blur(' + r.blur + 'px)',
                transform: 'scale(' + (1 + r.blur * 0.015) + ')',
              }}
            />
          ) : null}
          {r.image ? (
            <div
              className="theme-preview__scrim"
              aria-hidden="true"
              style={{ backgroundColor: 'rgba(255, 255, 255, ' + (r.scrim / 100).toFixed(2) + ')' }}
            />
          ) : null}
          <div className="theme-preview__card">
            <div className="theme-preview__title">示例卡片</div>
            <div className="theme-preview__text">正文保持深色字，卡片是白底，自定义的只有画布和主色。</div>
            <div className="theme-preview__row">
              <span className="theme-preview__btn">主色按钮</span>
              <span className="theme-preview__link">链接文字</span>
            </div>
          </div>
        </div>

        <div className="theme-set__block">
          <div className="theme-set__head">
            <span className="theme-set__title">背景色</span>
            <span className="theme-set__now" data-theme-bg-now="1">
              {r.bgId === 'custom' ? '自定义 ' + r.bg : (bgPresetById(r.bgId) || BG_PRESETS[0]).label}
            </span>
          </div>
          <div className="theme-swatches" role="group" aria-label="背景色">
            {BG_PRESETS.map(function (p) {
              const on = r.bgId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={'theme-swatch' + (on ? ' theme-swatch--on' : '')}
                  aria-pressed={on}
                  data-theme-bg={p.id}
                  onClick={function () {
                    void pickBg(p.id);
                  }}
                >
                  <span className="theme-swatch__dot" style={{ backgroundColor: p.color }} aria-hidden="true" />
                  <span className="theme-swatch__name">{p.label}</span>
                </button>
              );
            })}
          </div>
          <div className="theme-custom">
            <div className="theme-custom__row">
              <input
                type="color"
                className="theme-color"
                data-theme-bg-picker="1"
                aria-label="选择自定义背景色"
                value={bgPickerVal}
                onChange={function (e) {
                  setBgDraft(e.target.value);
                  setBgErr('');
                }}
              />
              <input
                type="text"
                className="input theme-hex"
                data-theme-bg-hex="1"
                aria-label="自定义背景色色值"
                value={bgDraft}
                maxLength={7}
                spellCheck={false}
                placeholder={FALLBACK_BG}
                onChange={function (e) {
                  setBgDraft(e.target.value);
                  setBgErr('');
                }}
              />
              <button type="button" className="btn btn--sm theme-custom__apply" data-theme-bg-apply="1" onClick={applyCustomBg}>
                应用底色
              </button>
            </div>
            {bgErr ? (
              <div className="small fbad" role="alert" data-theme-bg-err="1">
                {bgErr}
              </div>
            ) : (
              <span className="field__help">自定义只收浅色：深色正文和主色链接都要看得清。</span>
            )}
          </div>
        </div>

        <div className="theme-set__block">
          <div className="theme-set__head">
            <span className="theme-set__title">主色</span>
            <span className="theme-set__now" data-theme-accent-now="1">
              {r.accentId === 'custom'
                ? '自定义 ' + r.accent
                : (accentPresetById(r.accentId) || ACCENT_PRESETS[0]).label}
            </span>
          </div>
          <div className="theme-swatches" role="group" aria-label="主色">
            {ACCENT_PRESETS.map(function (p) {
              const on = r.accentId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={'theme-swatch' + (on ? ' theme-swatch--on' : '')}
                  aria-pressed={on}
                  data-theme-accent={p.id}
                  onClick={function () {
                    void pickAccent(p.id);
                  }}
                >
                  <span
                    className="theme-swatch__dot theme-swatch__dot--ring"
                    style={{ backgroundColor: p.color }}
                    aria-hidden="true"
                  />
                  <span className="theme-swatch__name">{p.label}</span>
                </button>
              );
            })}
          </div>
          <div className="theme-custom">
            <div className="theme-custom__row">
              <input
                type="color"
                className="theme-color"
                data-theme-accent-picker="1"
                aria-label="选择自定义主色"
                value={acPickerVal}
                onChange={function (e) {
                  setAcDraft(e.target.value);
                  setAcErr('');
                }}
              />
              <input
                type="text"
                className="input theme-hex"
                data-theme-accent-hex="1"
                aria-label="自定义主色色值"
                value={acDraft}
                maxLength={7}
                spellCheck={false}
                placeholder={FALLBACK_ACCENT}
                onChange={function (e) {
                  setAcDraft(e.target.value);
                  setAcErr('');
                }}
              />
              <button type="button" className="btn btn--sm theme-custom__apply" data-theme-accent-apply="1" onClick={applyCustomAccent}>
                应用主色
              </button>
            </div>
            {acErr ? (
              <div className="small fbad" role="alert" data-theme-accent-err="1">
                {acErr}
              </div>
            ) : (
              <span className="field__help">主色同时用在按钮白字和链接文字上，要够深（白底与背景上都 ≥ 4.5:1）。</span>
            )}
          </div>
        </div>

        <div className="theme-set__block">
          <div className="theme-set__head">
            <span className="theme-set__title">背景图片</span>
            <span className="theme-set__now" data-theme-img-now="1">
              {r.image ? '已设置' : '未设置'}
            </span>
          </div>
          {r.image ? (
            <div className="theme-img">
              <div className="theme-img__thumb">
                <img src={r.image} alt="当前背景图" data-theme-img-preview="1" />
              </div>
              <div className="theme-img__acts">
                <span className={'btn btn--sm theme-pick' + (busy ? ' theme-pick--busy' : '')}>
                  {busy ? '处理中…' : '更换图片'}
                  <input
                    type="file"
                    accept="image/*"
                    className="theme-file"
                    data-theme-img-input="1"
                    aria-label="选择背景图片"
                    disabled={busy}
                    onChange={onPickFile}
                  />
                </span>
                <button
                  type="button"
                  className="btn btn--sm btn--ghost theme-img__remove"
                  data-theme-img-remove="1"
                  disabled={busy}
                  onClick={function () {
                    void removeImage();
                  }}
                >
                  移除图片
                </button>
              </div>
            </div>
          ) : (
            <span className={'btn btn--block theme-pick' + (busy ? ' theme-pick--busy' : '')}>
              <Icon name="camera" size={18} />
              <span className="theme-pick__text">{busy ? '正在压缩图片…' : '选择一张图片当背景'}</span>
              <input
                type="file"
                accept="image/*"
                className="theme-file"
                data-theme-img-input="1"
                aria-label="选择背景图片"
                disabled={busy}
                onChange={onPickFile}
              />
            </span>
          )}

          {r.image ? (
            <div className="theme-range">
              <div className="theme-range__head">
                <label className="theme-range__label" htmlFor="theme-scrim">
                  白色遮罩
                </label>
                <span className="theme-range__val" data-theme-scrim-val="1">
                  {scrimPct}%
                </span>
              </div>
              <input
                id="theme-scrim"
                className="theme-range__input"
                type="range"
                min="0"
                max={SCRIM_MAX}
                step="5"
                value={scrimPct}
                data-theme-scrim="1"
                onChange={function (e) {
                  void setTheme({ scrim: Number(e.target.value) });
                }}
              />
              <span className="field__help">遮罩越浓，背景图越淡、卡片周围越干净；默认 30%。</span>
            </div>
          ) : null}
          {r.image ? (
            <div className="theme-range">
              <div className="theme-range__head">
                <label className="theme-range__label" htmlFor="theme-blur">
                  模糊
                </label>
                <span className="theme-range__val" data-theme-blur-val="1">
                  {blurPx}px
                </span>
              </div>
              <input
                id="theme-blur"
                className="theme-range__input"
                type="range"
                min="0"
                max={BLUR_MAX}
                step="1"
                value={blurPx}
                data-theme-blur="1"
                onChange={function (e) {
                  void setTheme({ blur: Number(e.target.value) });
                }}
              />
              <span className="field__help">模糊后背景更安静，适合细节多的照片；默认不模糊。</span>
            </div>
          ) : null}

          {imgErr ? (
            <div className="small fbad" role="alert" data-theme-img-err="1">
              {imgErr}
            </div>
          ) : null}
          <span className="field__help">
            选图后会自动压到 1600 像素内再存（JPG），跟着账号同步，换设备登录也能带上；当前有效对比度约{' '}
            {contrastRatio(r.accent, r.bg).toFixed(1)}:1。
          </span>
        </div>

        <button type="button" className="btn btn--ghost btn--block theme-reset" data-theme-reset="1" onClick={doReset}>
          恢复默认主题
        </button>

        <div className="note">
          <Icon name="info" />
          <span>
            主题与背景跟着账号同步：换设备登录同一个账号会自动带上；家人各用各的。当前：{nowLabel(scope)}。
          </span>
        </div>
      </div>
    </Sheet>
  );
}
