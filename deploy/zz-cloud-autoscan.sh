#!/system/bin/sh
# 云盘授权接手器：盯着联通云盘 App，一旦它变成「已登录」就自动把最新二维码塞进相册、
# 打开扫一扫，并把扫码页的控件结构写进日志，等人（或我）点最后一格「相册」。
#
# 为什么只做到「打开扫一扫」就停：
#   相册选择器的控件名在这台机器上没被观察到过，盲点坐标会误触（误触可能点到
#   「删除 / 清空」这类不可逆按钮）。把能确定的步骤做完、把不确定的留给人看，
#   比一个会乱点的自动脚本安全。
#
# 用法（root）：sh zz-cloud-autoscan.sh &  日志 /sdcard/wb-cloud-autoscan.log

R=/data/local/droidvm/rootfs
CREDS=$R/opt/wocloud-home/.wocloud/credentials.json
QR=$R/opt/wocloud-home/.wocloud/login-qr.png
GALLERY=/sdcard/Pictures
QRFILE=$GALLERY/wb-qr.png
LOG=/sdcard/wb-cloud-autoscan.log
CNT=/sdcard/.wb-autoscan.cnt
PKG=com.chinaunicom.bol.cloudapp

say() { echo "[$(date '+%m-%d %H:%M:%S')] $*" >>"$LOG"; }

# 把 ui 树拍成一行一节点的文本，方便 grep
hier() {
  uiautomator dump /sdcard/.wb-ui.xml >/dev/null 2>&1 || return 1
  [ -s /sdcard/.wb-ui.xml ] || return 1
  tr -d '\r' </sdcard/.wb-ui.xml | sed 's/></>\n</g' >/sdcard/.wb-ui.txt
  return 0
}

focus() { dumpsys window 2>/dev/null | grep -m1 mCurrentFocus; }

# bounds="[x1,y1][x2,y2]" -> 中心点
center_of() {
  sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p' \
    | head -1 | {
      read a b c d
      [ -n "$a" ] || exit 1
      echo $(( (a + c) / 2 )) $(( (b + d) / 2 ))
    }
}

logged_in() {
  focus | grep -q "$PKG/com.chinaunicom.bol.home.v.activity.MainActivity"
}

push_fresh_qr() {
  [ -f "$QR" ] || { say "没有二维码文件，等 login 守护生成"; return 1; }
  # 二维码 60 秒过期，超过 45 秒的不要，免得塞一张废码进相册让人白扫
  local age=$(( $(date +%s) - $(stat -c %Y "$QR" 2>/dev/null || echo 0) ))
  if [ "$age" -gt 45 ]; then say "二维码已 $age 秒，等下一轮"; return 1; fi
  mkdir -p "$GALLERY"
  # 同名覆盖：相册里永远只有一张 wb-qr.png，人不用在一堆图里找
  cp -f "$QR" "$QRFILE" || return 1
  chmod 644 "$QRFILE"
  am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$QRFILE" >/dev/null 2>&1
  content call --uri content://media/external/images/media --method scan_volume >/dev/null 2>&1
  say "已把最新二维码写入 $QRFILE（${age}s 龄）"
  return 0
}

open_scanner() {
  # 回到 App 前台。扫一扫图标只在「我的」页，底部 tab 的图标 bound 是 0 宽
  # （uiautomator 定位不到），所以用实测坐标 976,2230 切页。
  am start -n $PKG/com.chinaunicom.bol.home.v.activity.MainActivity >/dev/null 2>&1
  sleep 2
  hier || { say "取不到界面树"; return 1; }
  if ! grep -qF 'iv_scan_qrcode' /sdcard/.wb-ui.txt; then
    say "不在「我的」页，点底栏 976,2230 切过去"
    input tap 976 2230
    sleep 2
    hier || { say "切页后取不到界面树"; return 1; }
  fi
  local xy
  xy=$(grep -F 'iv_scan_qrcode' /sdcard/.wb-ui.txt | center_of)
  if [ -z "$xy" ]; then
    say "还是找不到扫一扫图标"
    return 1
  fi
  say "扫一扫图标中心 ($xy)，点击"
  input tap $xy
  sleep 2
  hier || { say "扫码页取不到界面树"; return 1; }
  cp -f /sdcard/.wb-ui.txt /sdcard/wb-scanpage.txt
  say "扫码页控件已存 /sdcard/wb-scanpage.txt（相册入口的 resource-id 从这里看）"
  grep -i 'album\|相册\|photo\|gallery' /sdcard/.wb-ui.txt | head -5 | while read -r l; do
    say "  候选: $(echo "$l" | cut -c1-200)"
  done
}

say "watcher started pid=$$"
while :; do
  if [ -f "$CREDS" ]; then
    sleep 300
    continue
  fi
  if ! logged_in; then
    sleep 20
    continue
  fi
  # 二维码太旧就先等下一轮——这不是失败，不该消耗重试次数
  if ! push_fresh_qr; then
    sleep 20
    continue
  fi
  n=$(cat "$CNT" 2>/dev/null || echo 0)
  if [ "$n" -ge 3 ]; then
    say "已试过 3 次，停手等人工看 /sdcard/wb-scanpage.txt"
    sleep 300
    continue
  fi
  echo $((n + 1)) >"$CNT"
  say "检测到云盘已登录，第 $((n + 1)) 次接手"
  if open_scanner; then
    say "交接停在「扫一扫已开」。剩下那一格相册入口，按 wb-scanpage.txt 里的 id 点。"
  else
    say "这次没走通，20 秒后重试"
  fi
  sleep 20
done
