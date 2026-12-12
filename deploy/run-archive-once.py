import sys, os, json
sys.path.insert(0, "/opt/workbench")
import archive

D = "/opt/workbench/data"
archive.init(D)
r = archive.run_once()
print("run_once:", json.dumps(r, ensure_ascii=False))
print("status:", json.dumps(archive.status(), ensure_ascii=False))
ad = "/opt/workbench/archive"
for f in sorted(os.listdir(ad)):
    p = os.path.join(ad, f)
    if os.path.isfile(p):
        print("%-40s %8d bytes" % (f, os.path.getsize(p)))
