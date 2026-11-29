#!/usr/bin/env bash
set -euo pipefail
work="$(mktemp -d)"
pid=""
cleanup(){ if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; fi; adb reverse --remove tcp:8788 || true; rm -rf "$work"; }
trap cleanup EXIT
echo 'Android device test started; not yet passed' > android-evidence/status.txt
adb logcat -c
adb install -r -t -g android-evidence/android_base.apk
adb shell pm path io.dcloud.HBuilder
echo "PASS: official debug APK installed on Android emulator"
adb shell getprop ro.build.version.sdk
adb shell mkdir -p /sdcard/Android/data/io.dcloud.HBuilder/apps
adb shell touch /sdcard/Android/data/io.dcloud.HBuilder/apps/.gc-write-probe
adb shell rm /sdcard/Android/data/io.dcloud.HBuilder/apps/.gc-write-probe
echo "PASS: debug resource directory writable"
runner-backend/globalchat-rust-server-test/target/release/globalchat-server-test --mode account --listen 127.0.0.1:8788 --db "$work/db.sqlite3" --media-dir "$work/media" >"$work/server.log" 2>&1 &
pid=$!
curl --retry 15 --retry-connrefused --fail --silent http://127.0.0.1:8788/healthz
adb reverse tcp:8788 tcp:8788
export GC_ANDROID_BASE="$PWD/android-evidence/android_base.apk"
export GC_ANDROID_EVIDENCE="$PWD/android-evidence"
export UNI_PLATFORM=app-plus UNI_OS_NAME=android
(cd design-v3/.app && npx --no-install jest --config jest.config.cjs --listTests --runInBand | tee "$GC_ANDROID_EVIDENCE/test-discovery.txt")
grep -q "globalchat-native.test.js" "$GC_ANDROID_EVIDENCE/test-discovery.txt"
set +e
(cd design-v3/.app && npx --no-install jest --config jest.config.cjs --runInBand --forceExit)
result=$?
set -e
if [[ "$result" != 0 ]]; then
  adb exec-out screencap -p > android-evidence/native-failure.png || true
  adb shell dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity" || true
  adb logcat -d -b crash -t 160 > android-evidence/android-crash.txt || true
  adb logcat -d -t 1800 | grep -E 'FATAL EXCEPTION|AndroidRuntime|ActivityManager.*(Killing|Process .*died)|io.dcloud.*(Exception|crash)' | tail -100 > android-evidence/android-runtime-diagnostic.txt || true
  adb reverse --list || true
  echo "FAIL: native automation returned $result" > android-evidence/status.txt
  exit "$result"
fi
echo 'PASS: Android standard debug base actual App business smoke test' > android-evidence/status.txt
