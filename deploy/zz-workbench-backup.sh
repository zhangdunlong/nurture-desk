#!/system/bin/sh
# 暖橙育儿工作台 · 数据每日快照（保留 7 天）
# 备份到 rootfs 之外（/data/local/droidvm/workbench-backups），
# 避免 rootfs 损坏时备份一起丢。
# 单实例用 pid 文件（禁止遍历 /proc，本机曾因此阻塞）。

R=/data/local/droidvm/rootfs
SRC=$R/opt/workbench/data
DST=/data/local/droidvm/workbench-backups
KEEP=7
LOG=$R/tmp/workbench-backup.log
PIDF=$R/tmp/workbench-backup.pid

log() { echo "[$(date '+%m-%d %H:%M')] $*" >> "$LOG" 2>/dev/null; }

# 单实例
if [ -f "$PIDF" ]; then
  old=$(cat "$PIDF" 2>/dev/null)
  if [ -n "$old" ] && kill -0 "$old" 2>/dev/null; then
    exit 0
  fi
fi
echo $$ > "$PIDF" 2>/dev/null

# 日志自限
if [ -f "$LOG" ]; then
  n=$(wc -l < "$LOG" 2>/dev/null)
  if [ -n "$n" ] && [ "$n" -gt 500 ]; then
    tail -n 200 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
  fi
fi

mkdir -p "$DST" 2>/dev/null
log "watcher started pid=$$"

while true; do
  today=$(date +%Y%m%d)
  if [ ! -d "$DST/$today" ]; then
    mkdir -p "$DST/$today" 2>/dev/null
    ok=1
    cnt=0
    for f in users.json state.json sessions.json news.json; do
      [ -f "$SRC/$f" ] || continue
      if cp "$SRC/$f" "$DST/$today/$f" 2>/dev/null; then
        s1=$(wc -c < "$SRC/$f" 2>/dev/null)
        s2=$(wc -c < "$DST/$today/$f" 2>/dev/null)
        if [ "$s1" = "$s2" ] && [ "$s1" -gt 0 ]; then
          cnt=$((cnt + 1))
        else
          ok=0
        fi
      else
        ok=0
      fi
    done

    # 其它家的数据各自落在 data/hh/<hid>/state.json，上面那个 for 拿不到。
    # 少了这一块，所谓「每日快照」其实只备份了服务器主人自己家 —— 开过
    # 「新家」名额的朋友，他们全家的记录一条都没进备份。
    if [ -d "$SRC/hh" ]; then
      for hid in "$SRC/hh"/*; do
        [ -d "$hid" ] || continue
        [ -f "$hid/state.json" ] || continue
        hb=$(basename "$hid")
        mkdir -p "$DST/$today/hh/$hb" 2>/dev/null
        if cp "$hid/state.json" "$DST/$today/hh/$hb/state.json" 2>/dev/null; then
          s1=$(wc -c < "$hid/state.json" 2>/dev/null)
          s2=$(wc -c < "$DST/$today/hh/$hb/state.json" 2>/dev/null)
          if [ "$s1" = "$s2" ] && [ "$s1" -gt 0 ]; then
            cnt=$((cnt + 1))
          else
            ok=0
          fi
        else
          ok=0
        fi
      done
    fi

    if [ "$ok" = "1" ] && [ "$cnt" -ge 2 ]; then
      log "snapshot $today ok ($cnt files)"
      n=$(ls -1d "$DST"/[0-9]* 2>/dev/null | wc -l)
      if [ "$n" -gt "$KEEP" ]; then
        ls -1d "$DST"/[0-9]* 2>/dev/null | sort | head -n $((n - KEEP)) | while read d; do
          rm -rf "$d" 2>/dev/null
          log "pruned $(basename "$d")"
        done
      fi
    else
      rm -rf "$DST/$today" 2>/dev/null
      log "snapshot $today FAILED (ok=$ok cnt=$cnt), removed"
    fi
  fi
  sleep 3600
done
