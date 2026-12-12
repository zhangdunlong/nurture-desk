#!/system/bin/sh
# 重启 workbench 服务（宿主 su 下执行），并回读健康检查 + CORS 自检。
#
# 教训（2026-12-12）：昨天图省事直接拼了
#   env -i PATH=... HOME=/root WORKBENCH_PIDFILE=...
# 把 WORKBENCH_ALLOW_ORIGIN 一起丢了。服务本身照常 200，但 CF 域名
# （app.example.com）发出的跨域请求拿不到 Access-Control-Allow-Origin，
# 浏览器直接拦掉 —— 现场看起来是「账号密码明明对，登录成功后卡死」。
# 现在把这条环境变量显式写回，并且每次重启都自检 ACAO 头。
R=/data/local/droidvm/rootfs
LOG=$R/tmp/workbench.log

# 站点域名不写死在这份脚本里：部署时 export，或用默认占位值（自检会提示对不对）。
#   WB_ALLOW_ORIGIN  → 跨域白名单父域，形如 .example.com
#   WB_ORIGIN        → 自检用的一个具体来源，必须落在上面那个父域里
WB_ALLOW_ORIGIN="${WB_ALLOW_ORIGIN:-.example.com}"
WB_ORIGIN="${WB_ORIGIN:-https://app.example.com}"

PID=$(cat "$R/tmp/workbench.pid" 2>/dev/null)
if [ -n "$PID" ]; then
  kill -TERM "$PID" 2>/dev/null
  i=0
  while [ $i -lt 20 ] && kill -0 "$PID" 2>/dev/null; do
    sleep 0.2
    i=$((i + 1))
  done
  kill -9 "$PID" 2>/dev/null
  echo "stopped pid=$PID"
else
  echo "no pidfile, skip stop"
fi
rm -f "$R/tmp/workbench.pid"

setsid chroot "$R" /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/root \
  WORKBENCH_PIDFILE=/tmp/workbench.pid \
  WORKBENCH_ALLOW_ORIGIN="$WB_ALLOW_ORIGIN" \
  /usr/bin/python3 /opt/workbench/server.py >> "$LOG" 2>&1 < /dev/null &
sleep 3

curl -s -m 4 -o /dev/null -w "healthz=%{http_code}\n" http://127.0.0.1:8800/healthz
curl -s -m 6 -o /dev/null -w "webp=%{http_code} type=%{content_type}\n" http://127.0.0.1:8800/tour/01-home.webp

echo "--- CORS 自检：Origin 必须回显 ---"
ACAO=$(curl -s -m 5 -D - -o /dev/null -H "Origin: $WB_ORIGIN" \
  http://127.0.0.1:8800/api/auth/status | tr -d '\r' | grep -i "^access-control-allow-origin:")
if [ -n "$ACAO" ]; then echo "OK  $ACAO"; else echo "FAIL 没有 ACAO 头，CF 域名下登录会在「同步」这步卡住"; fi

echo "pid=$(cat "$R/tmp/workbench.pid" 2>/dev/null)"
