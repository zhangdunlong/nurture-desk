#!/system/bin/sh
# 授权完成后清场：二维码图还留在相册里没意义（它是一张一次性登录码），
# 顺手把排查时截的两张系统截图一起删掉，MediaStore 里的行也一并删。
del() {
  name=$1
  content delete --uri content://media/external/images/media \
    --where "_display_name='$name'" 2>&1 | head -1
}
del wb-qr.png
del Screenshot_20261211-090347.png
del Screenshot_20261211-090420.png
rm -f /storage/emulated/0/Pictures/wb-qr.png
rm -f /storage/emulated/0/Pictures/Screenshots/Screenshot_20261211-090347.png
rm -f /storage/emulated/0/Pictures/Screenshots/Screenshot_20261211-090420.png
ls -l /storage/emulated/0/Pictures/ 2>/dev/null | tail -4
echo "---"
ls -l /storage/emulated/0/Pictures/Screenshots/ 2>/dev/null | tail -3
