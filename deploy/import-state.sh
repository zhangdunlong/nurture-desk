#!/system/bin/sh
# 把合并好的 state.json 换上去（宿主 su 下执行），带备份与回读校验
set -e
R=/data/local/droidvm/rootfs
D=$R/opt/workbench/data

cp "$D/state.json" "$D/state.json.bak-feeimport"
cp /sdcard/state.new.json "$D/state.json"
chmod 600 "$D/state.json"

echo "backup=$(stat -c %s "$D/state.json.bak-feeimport") new=$(stat -c %s "$D/state.json")"

chroot "$R" /usr/bin/python3 - <<'PY'
import json
p = "/opt/workbench/data/state.json"
d = json.load(open(p))
fees = [e for e in d["events"] if e.get("type") == "check_fee"]
total = sum(e["payload"]["amountFen"] for e in fees)
ins = sum(e["payload"]["insFen"] for e in fees)
print("events=%d check_fee=%d total=%.2f ins=%.2f self=%.2f"
      % (len(d["events"]), len(fees), total / 100.0, ins / 100.0, (total - ins) / 100.0))
print("updatedAt=%s" % d.get("updatedAt"))
PY
echo "readback-ok"
