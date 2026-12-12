import sys, os, json
sys.path.insert(0, "/opt/workbench")
import archive
import restore
import cloudbridge

D = "/opt/workbench/data"
archive.init(D)
restore.init(D)
cloudbridge.init(D)

print("boot:", cloudbridge.boot_line())
print("cloud:", json.dumps(cloudbridge.status(), ensure_ascii=False))

up = archive.status()
print("上行 latest=%s ageHours=%s onDisk=%s" % (up.get("latest"), up.get("ageHours"), up.get("onDisk")))

down = restore.status()
print("下行 waiting=%s done=%s" % (down.get("waiting"), down.get("done")))
print("上次导入 " + json.dumps({k: down.get(k) for k in ("ok", "file", "target", "added", "updated", "skipped", "error")}, ensure_ascii=False))

ad = "/opt/workbench/archive"
if os.path.isdir(ad):
    for r, _d, fs in os.walk(ad):
        for f in fs:
            p = os.path.join(r, f)
            print("archive: %s %s bytes" % (p.replace(ad, "archive"), os.path.getsize(p)))
inbox = "/opt/workbench/inbox"
if os.path.isdir(inbox):
    print("inbox:", sorted(os.listdir(inbox)))
