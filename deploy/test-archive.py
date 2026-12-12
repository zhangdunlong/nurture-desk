import sys

sys.path.insert(0, '/opt/workbench')
import archive  # noqa: E402

archive.init('/opt/workbench/data')
r = archive.run_once()
print('run_once ->', r)
s = archive.status()
print('status  ->', s)
