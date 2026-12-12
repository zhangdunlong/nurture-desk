# 造一份「另一个家庭」的备份 zip，用来验真实数据流（不碰自家数据）
import json
import os
import sys
import zipfile

st = {
    "format": "nurture-desk-state",
    "schemaVersion": 1,
    "profile": {"lmp": "2026-06-01"},
    "events": [{
        "id": "e2e-link-1",
        "type": "todo",
        "at": "2026-12-10",
        "payload": {"title": "通道连通测试"},
        "updatedAt": "2026-12-10T14:00:00Z",
    }],
    "updatedAt": "2026-12-10T14:00:00Z",
}

out = sys.argv[1] if len(sys.argv) > 1 else "e2e.zip"
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("README.txt", "e2e probe")
    z.writestr("hh/e2ekid1/state.json", json.dumps(st, ensure_ascii=False))
print("wrote %s %d bytes" % (out, os.path.getsize(out)))
