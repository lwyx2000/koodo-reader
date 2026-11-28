#!/usr/bin/env bash
# Uploads the built APK + version.json to the host directory that
# book-library-api mounts as APK_DIR (/apk inside the container).
#
#   APK_HOST=sos@192.168.3.53 APK_REMOTE_DIR=/mnt/mydatac/book-library-apk \
#     npm run apk:publish
#
# The container bind-mounts this directory, so no rebuild or restart is needed:
# the download page and /api/app/version pick the new file up immediately.

set -euo pipefail

cd "$(dirname "$0")/../.."

HOST="${APK_HOST:-sos@192.168.3.53}"
REMOTE_DIR="${APK_REMOTE_DIR:-/mnt/mydatac/book-library-apk}"
LOCAL_APK="apk/book-library-debug.apk"
LOCAL_JSON="apk/version.json"

if [ ! -f "$LOCAL_APK" ]; then
  echo "未找到 $LOCAL_APK，请先运行 npm run apk" >&2
  exit 1
fi
if [ ! -f "$LOCAL_JSON" ]; then
  echo "未找到 $LOCAL_JSON，请先运行 npm run apk" >&2
  exit 1
fi

echo "==> 上传到 ${HOST}:${REMOTE_DIR}"
ssh -o StrictHostKeyChecking=no "$HOST" "mkdir -p '$REMOTE_DIR'"
scp -o StrictHostKeyChecking=no "$LOCAL_APK" "$LOCAL_JSON" "$HOST:$REMOTE_DIR/"

echo "==> 校验服务端版本接口"
ssh -o StrictHostKeyChecking=no "$HOST" \
  "ls -lh '$REMOTE_DIR' && curl -s http://127.0.0.1:8102/api/app/version"

echo
echo "完成。手机端「设置 → 检查更新」或浏览器打开 http://192.168.3.53:8102/ 即可下载。"
