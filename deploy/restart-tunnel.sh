#!/system/bin/sh
# 重启手机上那个 cloudflared（隧道 ingress 改了必须重启才生效）。
# 它是 ppid=1 的独立进程，没有守护，所以这里负责「杀了再拉起」。
# setsid 是为了脱离 adb shell 的会话，否则 adb 一断，隧道也跟着没。

PID=$(ps -A -o PID,ARGS | grep -E 'cloudflared --config' | grep -v grep | awk '{print $1}')
echo "old pid: ${PID:-none}"
if [ -n "$PID" ]; then
  kill "$PID" 2>/dev/null
  sleep 3
  for i in 1 2 3 4 5; do
    kill -0 "$PID" 2>/dev/null || break
    sleep 1
  done
  kill -9 "$PID" 2>/dev/null
  echo "killed"
fi

setsid chroot /data/local/droidvm/rootfs /bin/sh /etc/cloudflared/run-tunnel.sh \
  > /data/local/droidvm/rootfs/tmp/cloudflared.out 2>&1 < /dev/null &
sleep 2
NEW=$(ps -A -o PID,ARGS | grep -E 'cloudflared --config' | grep -v grep | awk '{print $1}')
echo "new pid: ${NEW:-none}"
