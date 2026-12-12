#!/system/bin/sh
# 暖橙育儿工作台 · 归档回送（云盘 → 本地库）
#
# 这是 zz-wb-cloud-archive.sh 的反方向。那个脚本把 zip 送到云盘看得见的
# 目录，让云盘备份捡走；这个脚本把用户从云盘下载下来的备份捡回来，
# 投进 chroot 里的 inbox/，服务端的 restore 线程会解析、合并、入库。
#
# 为什么还要这一步：/sdcard 在 chroot 里看不见（rootfs/mnt 是空的），
# 所以「文件已经躺在手机上」并不等于「服务端能读到它」。中间必须有人搬。
#
# 扫两个地方，各有各的道理：
#   $ARCHIVE/导入/     我们自己规定的落点，用户容易记住
#   /sdcard/Download/  云盘 App 的默认下载位置，用户点了下载就落在这里
# 后者不敢按扩展名放行（那里面什么都有），只认两个中文前缀，见下。
#
# 单实例用 pid 文件（禁止遍历 /proc，本机曾因此阻塞）。

R=/data/local/droidvm/rootfs
INBOX=$R/opt/workbench/inbox
DONE=$INBOX/done
ARCHIVE=/sdcard/Documents/育儿归档
DL=/sdcard/Download
LOG=$R/tmp/wb-cloud-import.log
PIDF=$R/tmp/wb-cloud-import.pid

log() { echo "[$(date '+%m-%d %H:%M')] $*" >> "$LOG" 2>/dev/null; }

if [ -f "$PIDF" ]; then
  old=$(cat "$PIDF" 2>/dev/null)
  if [ -n "$old" ] && kill -0 "$old" 2>/dev/null; then
    exit 0
  fi
fi
echo $$ > "$PIDF" 2>/dev/null

if [ -f "$LOG" ]; then
  n=$(wc -l < "$LOG" 2>/dev/null)
  if [ -n "$n" ] && [ "$n" -gt 400 ]; then
    tail -n 150 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
  fi
fi

log "watcher started pid=$$"

# 已经把某个文件投进去过？（inbox 里等着，或已经导入完躺在 done/）
# 不查 done/ 的话，Download 里那份会每两分钟被重新导入一次，
# 虽然合并是幂等的，但日志会涨成一堵墙，看着像出了问题。
# done/ 要用前缀比：服务端在重名时会加 -HHMMSS 后缀（同名两份的来源
# 不同，硬覆盖会把上一份的痕迹抹掉），按全名比会认不出那是同一个文件。
seen() {
  b=$1
  [ -f "$INBOX/$b" ] && return 0
  [ -f "$DONE/$b" ] && return 0
  ls "$DONE/${b%.*}"* > /dev/null 2>&1 && return 0
  return 1
}

take() {
  f=$1
  [ -f "$f" ] || return 0
  b=$(basename "$f")
  seen "$b" && return 0
  if cp -f "$f" "$INBOX/.$b.part" 2>/dev/null; then
    # 先拷成隐藏的 .part 再改名：服务端的扫描只看正式名字，
    # 不会在半截文件上尝试解压出一个「坏压缩包」的错误。
    s1=$(wc -c < "$f" 2>/dev/null)
    s2=$(wc -c < "$INBOX/.$b.part" 2>/dev/null)
    if [ "$s1" = "$s2" ] && [ -n "$s1" ]; then
      mv -f "$INBOX/.$b.part" "$INBOX/$b" 2>/dev/null
      log "queued $b ($s1 bytes)"
      QUEUED=$((QUEUED + 1))
    else
      rm -f "$INBOX/.$b.part" 2>/dev/null
      log "FAILED $b (size mismatch)"
      FAILED=$((FAILED + 1))
    fi
  else
    log "FAILED $b (copy)"
    FAILED=$((FAILED + 1))
  fi
}

while true; do
  mkdir -p "$INBOX" "$DONE" 2>/dev/null
  QUEUED=0
  FAILED=0

  # 1) 我们规定的落点：整目录都认
  for f in "$ARCHIVE/导入"/*; do
    [ -f "$f" ] || continue
    take "$f"
  done

  # 2) 云盘 App 的默认下载位置：只认这两个中文前缀，
  #    别的（用户的照片、别人的 zip）一概不碰
  for f in "$DL"/育儿数据-*.zip "$DL"/育儿记录-*.json "$DL"/*/育儿数据-*.zip "$DL"/*/育儿记录-*.json; do
    [ -f "$f" ] || continue
    take "$f"
  done

  [ "$QUEUED" -gt 0 ] && log "queued $QUEUED file(s)"
  [ "$FAILED" -gt 0 ] && log "FAILED $FAILED file(s)"

  sleep 120
done
