#!/system/bin/sh
# 把 /sdcard/Pictures/wb-qr.png 注册进 MediaStore，让云盘扫码器的「我的相册」
# 能看到它。Android 11 起 MEDIA_SCANNER_SCAN_FILE 广播已被忽略，而
# content call scan_file 在这台 ROM 的 content 工具里没有实现，所以直接插一行。
# MediaProvider 只认 /storage/emulated/0 开头的路径，/sdcard 会被当成非法路径拒掉
F=/storage/emulated/0/Pictures/wb-qr.png
[ -f "$F" ] || { echo "no file"; exit 1; }
S=$(stat -c %s "$F")
T=$(date +%s)000
echo "file=$F size=$S"
content insert --uri content://media/external/images/media \
  --bind _data:s:"$F" \
  --bind _display_name:s:wb-qr.png \
  --bind mime_type:s:image/png \
  --bind _size:i:"$S" \
  --bind date_added:l:"$T" \
  --bind date_modified:l:"$T" 2>&1
