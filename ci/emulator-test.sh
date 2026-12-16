#!/bin/bash
set -x
OUT=ci/out; mkdir -p $OUT
PKG=fr.pleinfrontiere.app
shot(){ adb exec-out screencap -p > $OUT/$1.png; }
adb logcat -c
adb install -r ci/app.apk
adb shell pm grant $PKG android.permission.ACCESS_FINE_LOCATION
adb shell pm grant $PKG android.permission.ACCESS_COARSE_LOCATION
adb shell settings put secure location_mode 3 || true
adb emu geo fix 6.3554 46.9035
adb shell am start -n $PKG/.MainActivity
sleep 4; adb emu geo fix 6.3554 46.9035
sleep 14; shot 01_demarrage
PID=$(adb shell pidof $PKG | tr -d '\r')
adb forward tcp:9222 localabstract:webview_devtools_remote_$PID
sleep 2
curl -s localhost:9222/json > $OUT/cdp.json
timeout 300 node ci/drive.js || echo "drive.js a échoué"
shot 99_fin
adb logcat -d -s CarbubuJS:* chromium:E AndroidRuntime:E > $OUT/logcat.txt
adb logcat -d > $OUT/logcat_complet.txt
exit 0
