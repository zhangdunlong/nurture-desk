import sys, json
sys.path.insert(0, "/opt/workbench")
import cloudbridge

cloudbridge.init("/opt/workbench/data")
rid = cloudbridge.ensure_remote()
ok, out, err = cloudbridge._run(["ls", "--dir", rid, "--json", "--limit", "200"], 60)
if not ok:
    print("ls failed:", (err or out)[:200])
    raise SystemExit(1)
doc = json.loads(out)
rows = [(str(e.get("name")), e.get("size")) for e in cloudbridge._entries(doc)
        if str(e.get("name") or "").endswith(".zip")]
print("云盘目录 %s 里 zip 共 %d 份：" % (rid, len(rows)))
for n, s in rows:
    print("  %-34s %s bytes" % (n, s))
