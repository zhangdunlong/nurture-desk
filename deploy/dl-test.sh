#!/bin/sh
# 单独试「取直链」这一步，看 V1/V2 到底哪个报什么。
export HOME=/opt/wocloud-home
export PATH=/usr/local/bin:/usr/bin:/bin
export LANG=C.UTF-8
FID='EBf0u_UuxVFcemmrkdM7XuaIdTPuua0A8w6gWIjyUgv+tsSUxOjRlSQ7sAHeSOVFkJPkar'
echo "=== default ==="
node /opt/wocloud/wocloud.mjs download "$FID"
echo "=== api v1 ==="
node /opt/wocloud/wocloud.mjs download "$FID" --api v1
echo "=== api v2 ==="
node /opt/wocloud/wocloud.mjs download "$FID" --api v2
