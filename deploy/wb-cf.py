"""Cloudflare DNS 辅助：查询/创建 work AAAA 记录。标准库，直连。"""
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

# Zone ID 与域名都从环境变量读：仓库里不写死任何账号标识。
#   CF_ZONE_ID=<你的 zone id> CF_API_TOKEN=<token> SITE_DIRECT_HOST=direct.example.com
ZID = os.environ.get('CF_ZONE_ID', '')
TOK = os.environ.get('CF_API_TOKEN', '')
DOMAIN = os.environ.get('SITE_DIRECT_HOST', 'direct.example.com')
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def cf(path, method='GET', body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        'https://api.cloudflare.com/client/v4' + path, data=data, method=method,
        headers={'Authorization': 'Bearer ' + TOK, 'Content-Type': 'application/json'})
    try:
        with opener.open(req, timeout=25) as f:
            return json.loads(f.read().decode())
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode())
    except Exception as e:
        return {'success': False, 'errors': [repr(e)]}


def v6():
    out = subprocess.run(['ip', '-6', 'addr', 'show', 'wlan0'],
                         capture_output=True, text=True, timeout=10).stdout
    for line in out.splitlines():
        line = line.strip()
        if line.startswith('inet6') and 'mngtmpaddr' in line:
            addr = line.split()[1].split('/')[0]
            if not addr.startswith(('fe80', 'fd', '::1')):
                return addr
    return None


mode = sys.argv[1] if len(sys.argv) > 1 else 'query'
r = cf('/zones/%s/dns_records?name=%s' % (ZID, DOMAIN))
recs = r.get('result') or []
print('query success=%s errors=%s' % (r.get('success'), r.get('errors')))
for x in recs:
    print('  existing', x['type'], x['content'], 'proxied=', x['proxied'])
if mode == 'create':
    existing = next((x for x in recs if x['type'] == 'AAAA'), None)
    addr = v6()
    print('local v6 =', addr)
    if existing:
        print('AAAA exists, patching')
        out = cf('/zones/%s/dns_records/%s' % (ZID, existing['id']), 'PATCH',
                 {'type': 'AAAA', 'name': DOMAIN, 'content': addr, 'proxied': False, 'ttl': 1})
    else:
        print('creating AAAA')
        out = cf('/zones/%s/dns_records' % ZID, 'POST',
                 {'type': 'AAAA', 'name': DOMAIN, 'content': addr, 'proxied': False, 'ttl': 1})
    print('write success=%s errors=%s' % (out.get('success'), out.get('errors')))
    if out.get('success'):
        print('record:', out['result']['type'], out['result']['name'], out['result']['content'])
