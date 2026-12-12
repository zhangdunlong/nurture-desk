#!/system/bin/sh
# 工作台一键部署 + 自检。在宿主 shell（su）下执行。
# 用法：sh /data/local/droidvm/rootfs/opt/workbench/deploy.sh
R=/data/local/droidvm/rootfs
D=$R/opt/workbench
LOG=$R/tmp/workbench.log

echo "=== [1/5] 目录 ==="
mkdir -p "$D" && echo "ok $D"

echo "=== [2/5] 文件校验 ==="
for f in server.py; do
  [ -f "$D/$f" ] || { echo "FAIL missing $f"; exit 1; }
  echo "ok $f $(stat -c %s "$D/$f") bytes"
done

echo "=== [3/5] 语法检查 ==="
chroot "$R" /usr/bin/python3 -c "import py_compile;py_compile.compile('/opt/workbench/server.py',doraise=True)" \
  && echo "ok syntax" || { echo "FAIL syntax"; exit 1; }

echo "=== [4/5] 启动守护 ==="
if [ -f /data/adb/service.d/zz-workbench.sh ]; then
  chmod 755 /data/adb/service.d/zz-workbench.sh
  echo "ok guard installed"
else
  echo "WARN guard not installed, manual start"
fi
# 若未运行则拉起（幂等）
CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:8800/healthz 2>/dev/null)
if [ "$CODE" != "200" ]; then
  rm -f "$R/tmp/workbench.pid"
  setsid chroot "$R" /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/root \
    WORKBENCH_PIDFILE=/tmp/workbench.pid \
    /usr/bin/python3 /opt/workbench/server.py >> "$LOG" 2>&1 < /dev/null &
  sleep 2
fi

echo "=== [5/5] 自检 ==="
C1=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:8800/ 2>/dev/null)
C2=$(curl -s --max-time 3 http://127.0.0.1:8800/healthz 2>/dev/null)
C3=$(curl -s --max-time 5 http://127.0.0.1:8800/api/status 2>/dev/null | /usr/bin/python3 -c "import sys,json;d=json.load(sys.stdin);print('system=%s services=%s'%(bool(d.get('system')),len(d.get('services',[]))))" 2>&1)
echo "1. HTTP /            -> $C1"
echo "2. /healthz          -> $C2"
echo "3. /api/status       -> $C3"
echo "4. zero-dep flask    -> $(chroot "$R" /usr/bin/python3 -c 'import flask' 2>&1 | tail -1)"
echo "5. pid               -> $(cat "$R/tmp/workbench.pid" 2>/dev/null)"
