import sys, os, json
sys.path.insert(0, "/opt/workbench")
import archive, restore, cloudbridge

D = "/opt/workbench/data"
archive.init(D)
restore.init(D)
cloudbridge.init(D)

print("boot:", cloudbridge.boot_line())
print("logged_in:", cloudbridge.logged_in())
print("ensure_remote:", cloudbridge.ensure_remote())
print("status0:", json.dumps(cloudbridge.status(), ensure_ascii=False))
print("upload:", json.dumps(cloudbridge.upload_pending(max_n=5), ensure_ascii=False, default=str))
print("pull:", json.dumps(cloudbridge.pull_new(max_n=2), ensure_ascii=False, default=str))
print("status1:", json.dumps(cloudbridge.status(), ensure_ascii=False))
print("restore:", json.dumps(restore.run_once(), ensure_ascii=False, default=str))
