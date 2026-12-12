#!/system/bin/sh
# 把新的 server.py 换上去并做语法检查（宿主 su 下执行）
set -e
R=/data/local/droidvm/rootfs
D=$R/opt/workbench

cp /data/local/tmp/server.py.new "$D/server.py"
chmod 644 "$D/server.py"
md5sum /data/local/tmp/server.py.new "$D/server.py"

chroot "$R" /usr/bin/python3 -c 'import py_compile;py_compile.compile("/opt/workbench/server.py",doraise=True);print("syntax-ok")'
echo "replace-ok"
