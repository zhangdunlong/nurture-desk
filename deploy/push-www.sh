#!/system/bin/sh
# 把 /sdcard/wb-dist 的最新构建同步到 chroot 站点根，并原子替换
#
# 关键教训（2026-12-11）：这里**不能**只挑 index.html / favicon.svg / assets/ 复制。
# public/ 下的其它东西（tour/ 里那四张界面预览图）同样在 dist 里，漏掉之后
# CF Pages 上一切正常（wrangler 是整目录上传），只有自建站点「游客页图片全裂」——
# 这种差异从代码里看不出来，只能靠「整棵树复制」从根上避免。
set -e
W=/data/local/droidvm/rootfs/opt/workbench/www
S=/sdcard/wb-dist

[ -f "$S/index.html" ] || { echo "FAIL 缺少 index.html"; exit 1; }

# 先在新目录里组装，全部就位后再切换，避免中途 404
rm -rf "$W.new"
mkdir -p "$W.new"
for f in "$S"/*; do
  case "$(basename "$f")" in
    _headers) continue ;;   # CF Pages 专用，Caddy 不认
  esac
  cp -r "$f" "$W.new/"
done

find "$W.new" -type d -exec chmod 755 {} +
find "$W.new" -type f -exec chmod 644 {} +

# 补齐校验：dist 里每个文件都要在站点根里出现，少一个就放弃切换。
# 宁可停在旧版本，也不要上线一个「少了某张图」的半成品。
miss=0
for f in $(cd "$S" && find . -type f ! -name _headers); do
  if [ ! -f "$W.new/$f" ]; then
    echo "FAIL 少了 $f"
    miss=$((miss + 1))
  fi
done
if [ "$miss" -ne 0 ]; then
  echo "FAIL 共缺 $miss 个文件，已放弃切换"
  exit 1
fi

# 保留原目录属主，替换后一次性生效
OWNER=$(stat -c '%u:%g' "$W")
rm -rf "$W.old"
mv "$W" "$W.old"
mv "$W.new" "$W"
chown -R "$OWNER" "$W"
rm -rf "$W.old"

echo "OK deployed $(cd "$S" && find . -type f ! -name _headers | wc -l) 个文件"
ls -la "$W" "$W/tour"
