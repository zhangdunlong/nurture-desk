#!/system/bin/sh
# 暖橙育儿工作台 · 归档外送
#
# 服务端每天把所有家的数据压成一个 zip，落在 chroot 里的 archive/ 下。
# 问题在于：chroot 里的路径云盘 App 根本看不见（那在 /data 下面，没 root 进不去）。
# 所以这里再往外挪一层，把 zip 放到 /sdcard/Documents/育儿归档/。
#
# 目标很直白：那个目录里永远躺着最近十几份完整归档。联通云盘（或者任何
# 一家的）「文档备份」一开，就会把这个目录里的 zip 捡走。人不用记、不用点。
#
# 为什么不用软链：/sdcard 是 FUSE 挂载，MediaProvider 不认指向 /data 的软链，
# 云盘 App 扫的时候会看到一个打不开的条目。复制虽然笨，但一定能读。
#
# 单实例用 pid 文件（禁止遍历 /proc，本机曾因此阻塞）。

R=/data/local/droidvm/rootfs
SRC=$R/opt/workbench/archive
DST=/sdcard/Documents/育儿归档
KEEP=14
LOG=$R/tmp/wb-cloud-archive.log
PIDF=$R/tmp/wb-cloud-archive.pid

log() { echo "[$(date '+%m-%d %H:%M')] $*" >> "$LOG" 2>/dev/null; }

if [ -f "$PIDF" ]; then
  old=$(cat "$PIDF" 2>/dev/null)
  if [ -n "$old" ] && kill -0 "$old" 2>/dev/null; then
    exit 0
  fi
fi
echo $$ > "$PIDF" 2>/dev/null

# 日志自限：这个循环每 10 分钟一次，不截断一个月就几十 MB
if [ -f "$LOG" ]; then
  n=$(wc -l < "$LOG" 2>/dev/null)
  if [ -n "$n" ] && [ "$n" -gt 400 ]; then
    tail -n 150 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
  fi
fi

log "watcher started pid=$$"

while true; do
  mkdir -p "$DST" 2>/dev/null
  copied=0
  failed=0
  for f in "$SRC"/育儿数据-*.zip; do
    [ -f "$f" ] || continue
    b=$(basename "$f")
    # 目标里已经有同名文件就跳过：zip 是一次写完再 os.replace 过来的，
    # 同名就是同一份，不需要每次循环都重拷几百 KB
    [ -f "$DST/$b" ] && continue
    if cp -f "$f" "$DST/$b" 2>/dev/null; then
      s1=$(wc -c < "$f" 2>/dev/null)
      s2=$(wc -c < "$DST/$b" 2>/dev/null)
      if [ "$s1" = "$s2" ] && [ -n "$s1" ]; then
        copied=$((copied + 1))
      else
        # 拷了一半：宁可删掉也不要留，云盘那边会把它当成一份好备份传上去
        rm -f "$DST/$b" 2>/dev/null
        failed=$((failed + 1))
      fi
    else
      failed=$((failed + 1))
    fi
  done
  [ "$copied" -gt 0 ] && log "copied $copied file(s)"
  [ "$failed" -gt 0 ] && log "FAILED $failed file(s)"

  # 目标目录也留 KEEP 份。不清理的话手机存储会被慢慢吃掉，
  # 而且云盘那边也会堆一堆没人看过的东西
  cnt=$(ls -1 "$DST"/育儿数据-*.zip 2>/dev/null | wc -l)
  if [ -n "$cnt" ] && [ "$cnt" -gt "$KEEP" ]; then
    ls -1 "$DST"/育儿数据-*.zip 2>/dev/null | sort | head -n $((cnt - KEEP)) | while read -r f; do
      rm -f "$f" 2>/dev/null
      log "pruned $(basename "$f")"
    done
  fi

  sleep 600
done
