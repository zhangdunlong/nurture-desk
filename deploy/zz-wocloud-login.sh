#!/system/bin/sh
# 云盘登录引导的「常驻二维码」
#
# wocloud 的 login 每次只等 5 分钟、5 张二维码就退出。人不可能随叫随到，
# 于是这里让它一直转：没登录就起一轮，退出了就再起一轮。这样任何时候
# 要扫码，$HOME/.wocloud/login-qr.png 里都有一张没过期的。
#
# 已经有凭证就彻底不干活（每 30 分钟看一眼），别在后台空转 Node。

R=/data/local/droidvm/rootfs
CREDS=$R/opt/wocloud-home/.wocloud/credentials.json
QR=$R/opt/wocloud-home/.wocloud/login-qr.png
LOG=$R/tmp/wocloud-login.log
PIDF=$R/tmp/wocloud-login.pid

log() { echo "[$(date '+%m-%d %H:%M')] $*" >> "$LOG" 2>/dev/null; }

if [ -f "$PIDF" ]; then
  old=$(cat "$PIDF" 2>/dev/null)
  if [ -n "$old" ] && kill -0 "$old" 2>/dev/null; then exit 0; fi
fi
echo $$ > "$PIDF" 2>/dev/null

if [ -f "$LOG" ]; then
  n=$(wc -l < "$LOG" 2>/dev/null)
  if [ -n "$n" ] && [ "$n" -gt 300 ]; then
    tail -n 100 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
  fi
fi

log "login supervisor started pid=$$"

while true; do
  if [ -f "$CREDS" ]; then
    sleep 1800
    continue
  fi
  log "starting a login round"
  chroot "$R" /usr/bin/env -i HOME=/opt/wocloud-home PATH=/usr/local/bin:/usr/bin:/bin TMPDIR=/tmp \
    /usr/local/bin/node /opt/wocloud/wocloud.mjs login --image /tmp/wocloud-qr.png >> "$LOG" 2>&1
  log "login round ended (creds: $([ -f "$CREDS" ] && echo yes || echo no))"
  sleep 5
done
