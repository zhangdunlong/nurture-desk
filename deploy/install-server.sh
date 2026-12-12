#!/system/bin/sh
# 工作台服务端更新（在宿主 shell / su 下执行）
# 用 /sdcard/wb-srv 作为中转目录：adb push 直接写 /data 需要 root，
# 而 adb shell 默认不是 root，绕一圈最省事。
set -e

R=/data/local/droidvm/rootfs
D=$R/opt/workbench
S=/sdcard/wb-srv
A=/data/adb/service.d

if [ ! -f "$S/server.py" ]; then
  echo "FAIL 缺少 $S/server.py"
  exit 1
fi

# 留一份能回滚的：这次动的是线上正在跑的进程，
# 出问题时能一条 cp 退回去，比现场调试快得多
BAK=$D/.bak-$(date +%m%d-%H%M)
mkdir -p "$BAK"
if [ -f "$D/server.py" ]; then cp "$D/server.py" "$BAK/server.py"; fi
if [ -f "$D/archive.py" ]; then cp "$D/archive.py" "$BAK/archive.py"; fi
if [ -f "$A/zz-workbench-backup.sh" ]; then cp "$A/zz-workbench-backup.sh" "$BAK/zz-workbench-backup.sh"; fi

cp "$S/server.py" "$D/server.py"
chmod 755 "$D/server.py"
if [ -f "$S/archive.py" ]; then
  cp "$S/archive.py" "$D/archive.py"
  chmod 755 "$D/archive.py"
fi
if [ -f "$D/restore.py" ]; then cp "$D/restore.py" "$BAK/restore.py"; fi
if [ -f "$S/restore.py" ]; then
  cp "$S/restore.py" "$D/restore.py"
  chmod 755 "$D/restore.py"
fi

if [ -f "$S/zz-workbench-backup.sh" ]; then
  cp "$S/zz-workbench-backup.sh" "$A/zz-workbench-backup.sh"
  chmod 755 "$A/zz-workbench-backup.sh"
fi
if [ -f "$S/zz-wb-cloud-archive.sh" ]; then
  cp "$S/zz-wb-cloud-archive.sh" "$A/zz-wb-cloud-archive.sh"
  chmod 755 "$A/zz-wb-cloud-archive.sh"
fi
if [ -f "$S/zz-wb-cloud-import.sh" ]; then
  cp "$S/zz-wb-cloud-import.sh" "$A/zz-wb-cloud-import.sh"
  chmod 755 "$A/zz-wb-cloud-import.sh"
fi

# 手机上的 python 版本和开发机不一定一样，语法检查在 chroot 里做才有意义
chroot "$R" /usr/bin/python3 -c "import py_compile;py_compile.compile('/opt/workbench/server.py',doraise=True)" \
  || { echo "FAIL server.py 语法"; exit 1; }
chroot "$R" /usr/bin/python3 -c "import py_compile;py_compile.compile('/opt/workbench/archive.py',doraise=True)" \
  || { echo "FAIL archive.py 语法"; exit 1; }
chroot "$R" /usr/bin/python3 -c "import py_compile;py_compile.compile('/opt/workbench/restore.py',doraise=True)" \
  || { echo "FAIL restore.py 语法"; exit 1; }

echo "OK installed  bak=$BAK"
ls -la "$D/server.py" "$D/archive.py" "$D/restore.py" "$A/zz-workbench-backup.sh" "$A/zz-wb-cloud-archive.sh" "$A/zz-wb-cloud-import.sh"
