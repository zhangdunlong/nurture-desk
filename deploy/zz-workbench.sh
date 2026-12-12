#!/system/bin/sh
# 工作台服务守护：PID 文件单实例 + healthz 探活 + 60s 自检
# 禁止遍历 /proc/*/cmdline（本机曾因读取 /proc 阻塞导致单核 100%）
R=/data/local/droidvm/rootfs
PIDF=$R/tmp/workbench.pid
LOG=$R/tmp/workbench.log

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >> "$LOG"
}

# 日志超 2MB 截断保留末 500 行
rotate() {
  sz=$(stat -c %s "$LOG" 2>/dev/null || echo 0)
  if [ "$sz" -gt 2097152 ]; then
    tail -n 500 "$LOG" > "$LOG.rot" 2>/dev/null && mv "$LOG.rot" "$LOG"
  fi
}

alive() {
  [ -f "$PIDF" ] || return 1
  pid=$(cat "$PIDF" 2>/dev/null)
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  return 0
}

healthy() {
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:8800/healthz 2>/dev/null)
  [ "$code" = "200" ] || return 1
  return 0
}

start() {
  rotate
  cd "$R" || return 1
  rm -f "$PIDF"
  setsid chroot "$R" /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/root \
    WORKBENCH_PIDFILE=/tmp/workbench.pid \
    /usr/bin/python3 /opt/workbench/server.py >> "$LOG" 2>&1 < /dev/null &
  sleep 2
  log "started pid=$(cat "$PIDF" 2>/dev/null)"
}

while true; do
  if alive && healthy; then
    sleep 60
    continue
  fi
  if alive; then
    pid=$(cat "$PIDF")
    log "unhealthy, killing pid=$pid"
    kill -9 "$pid" 2>/dev/null
    rm -f "$PIDF"
  fi
  log "probe failed, restarting"
  start
  sleep 6
done
