#!/bin/bash
set -x
OUT=ci/out; mkdir -p $OUT
PKG=fr.pleinfrontiere.app
shot(){ adb exec-out screencap -p > $OUT/$1.png; }
adb logcat -c
adb install -r ci/app.apk
adb shell pm grant $PKG android.permission.ACCESS_FINE_LOCATION
adb shell pm grant $PKG android.permission.ACCESS_COARSE_LOCATION
adb emu geo fix 6.9293 46.9900
sleep 20
ready=0
for attempt in 1 2 3; do
  adb shell am start -W -n $PKG/.MainActivity
  for i in $(seq 1 18); do
    sleep 5; adb emu geo fix 6.9293 46.9900
    if adb logcat -d -s CarbubuJS:* | grep -q "init ok"; then ready=1; break; fi
  done
  [ $ready = 1 ] && break
  echo "Appli pas prête, relance ($attempt)"; adb shell am force-stop $PKG; sleep 5
done
sleep 15; shot 04_attente
PID=$(adb shell pidof $PKG | tr -d '\r'); echo "PID=$PID"
adb shell cat /proc/net/unix | grep -i devtools > $OUT/sockets.txt
adb forward tcp:9222 localabstract:webview_devtools_remote_$PID
sleep 2
curl -s localhost:9222/json/version > $OUT/cdp_version.json
curl -s localhost:9222/json/list > $OUT/cdp.json
timeout 300 node ci/drive.js || echo "drive.js a échoué"
shot 99_fin
adb shell uiautomator dump /sdcard/ui.xml && adb pull /sdcard/ui.xml $OUT/ui.xml
adb logcat -d -s CarbubuJS:* chromium:* AndroidRuntime:E > $OUT/logcat.txt
adb logcat -d > $OUT/logcat_complet.txt
exit 0
