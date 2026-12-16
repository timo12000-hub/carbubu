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
adb shell am start -W -n $PKG/.MainActivity
for i in 1 2 3 4; do sleep 10; adb emu geo fix 6.9293 46.9900; shot 0${i}_attente; done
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
