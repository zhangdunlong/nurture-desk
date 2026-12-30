/**
 * 首页宝宝照片：出生后（产褥期 / 婴儿期）把阶段卡右侧的橙瓣小兔换成宝宝自己的照片。
 *
 *  - BabyHeroArt：有照片显示照片（点一下可换 / 可恢复默认插画），没有照片就显示原来的小兔，
 *    旁边多一个小的相机按钮；
 *  - BabyPhotoSheet：选图 → 自动裁方压 JPEG → 存本机 → 立即在首页生效。
 *
 * 孕期不显示这个入口（还没出生，用孕周插画更合适）。
 */
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Icon } from './icons';
import { Sheet } from './components';
import { toast } from './toast';
import { activeBabyOf, useApp } from '../data/store';
import {
  babyPhotoKey,
  cachedBabyPhoto,
  fileToBabyPhotoDataUrl,
  loadBabyPhotos,
  removeBabyPhoto,
  saveBabyPhoto,
  subscribeBabyPhotos,
} from '../data/baby-photo';
import { RabbitArt } from '../pages/HomeBaby';

export function BabyHeroArt() {
  const s = useApp();
  const baby = activeBabyOf(s.profile);
  const key = babyPhotoKey(baby ? baby.id : '');
  const [photo, setPhoto] = useState(function () {
    return cachedBabyPhoto(key);
  });
  const [open, setOpen] = useState(false);

  useEffect(
    function () {
      let alive = true;
      const sync = function () {
        if (alive) setPhoto(cachedBabyPhoto(key));
      };
      const off = subscribeBabyPhotos(sync);
      sync();
      void loadBabyPhotos().then(sync);
      return function () {
        alive = false;
        off();
      };
    },
    [key]
  );

  return (
    <>
      {photo ? (
        <button
          className="hero__art hero__photo"
          type="button"
          data-baby-photo="1"
          aria-label="换宝宝照片"
          onClick={() => setOpen(true)}
        >
          <img src={photo} alt="宝宝照片" />
          <span className="hero__photo-badge" aria-hidden="true">
            <Icon name="camera" size={14} />
          </span>
        </button>
      ) : (
        <>
          <RabbitArt />
          <button
            className="hero__photo-add"
            type="button"
            data-baby-photo="0"
            aria-label="放一张宝宝照片"
            onClick={() => setOpen(true)}
          >
            <Icon name="camera" size={14} />
            <span>放张照片</span>
          </button>
        </>
      )}
      <BabyPhotoSheet open={open} onClose={() => setOpen(false)} photoKey={key} photo={photo} />
    </>
  );
}

function BabyPhotoSheet({
  open,
  onClose,
  photoKey,
  photo,
}: {
  open: boolean;
  onClose: () => void;
  photoKey: string;
  photo: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(
    function () {
      if (open) setErr('');
    },
    [open]
  );

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files && input.files[0] ? input.files[0] : null;
    input.value = '';
    if (!file || busy) return;
    setBusy(true);
    setErr('');
    try {
      const url = await fileToBabyPhotoDataUrl(file);
      const r = await saveBabyPhoto(photoKey, url);
      if (!r.ok) {
        setErr(r.error || '照片没有存下来，请再试一次');
        return;
      }
      toast('宝宝照片已换好');
      onClose();
    } catch (ex) {
      const m = ex && typeof ex === 'object' && typeof (ex as { message?: unknown }).message === 'string' ? (ex as { message: string }).message : '';
      setErr(m || '照片处理没有成功，换一张试试');
    } finally {
      setBusy(false);
    }
  }

  async function clearPhoto() {
    if (busy) return;
    setBusy(true);
    setErr('');
    const r = await removeBabyPhoto(photoKey);
    setBusy(false);
    if (!r.ok) {
      setErr(r.error || '照片没有清掉，请稍后再试');
      return;
    }
    toast('已换回默认插画');
    onClose();
  }

  return (
    <Sheet open={open} title="宝宝照片" onClose={onClose}>
      <div className="stack baby-photo-sheet" data-baby-photo-sheet="1">
        <div className="baby-photo-prev">
          {photo ? <img src={photo} alt="宝宝照片预览" /> : <RabbitArt />}
        </div>
        <div className="small muted">这张照片只显示在首页的阶段概览卡上，只存在这台设备里，不上传、也不同步到其它设备。</div>
        <input
          ref={inputRef}
          id="baby-photo-file"
          className="sr-only"
          type="file"
          accept="image/*"
          data-baby-photo-file="1"
          onChange={onFile}
        />
        <button
          className="btn btn--primary btn--block"
          type="button"
          data-baby-photo-pick="1"
          disabled={busy}
          onClick={() => {
            if (inputRef.current) inputRef.current.click();
          }}
        >
          {busy ? '处理中…' : photo ? '换一张照片' : '选一张宝宝照片'}
        </button>
        {photo ? (
          <button className="btn btn--ghost btn--block" type="button" data-baby-photo-clear="1" disabled={busy} onClick={clearPhoto}>
            恢复默认插画
          </button>
        ) : null}
        {err ? (
          <div className="note note--danger" role="alert">
            <Icon name="alert" />
            <span>{err}</span>
          </div>
        ) : null}
        <div className="small muted">建议选正面、光线清楚、脸在中间的照片；会自动裁成方形并压缩，原图不会保存。</div>
      </div>
    </Sheet>
  );
}
