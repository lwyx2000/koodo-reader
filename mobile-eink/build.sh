#!/usr/bin/env bash
# 拾卷电纸版（原生 Android 4.4 构建）——不依赖 Gradle / AndroidX，
# 直接用 aapt2 + javac + d8 + zipalign + apksigner 出包。
# 用法：bash mobile-eink/build.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$ROOT/.." && pwd)"
SDK="${ANDROID_HOME:-/d/android-sdk}"
BT="$SDK/build-tools/35.0.0"
AJ="$SDK/platforms/android-35/android.jar"
JDK="${EINK_JDK:-/d/java/jdk-21.0.13.1+2}"
KS="$REPO/mobile-compat/android/app/book-library.keystore"

m() { cygpath -m "$1" 2>/dev/null || echo "$1"; }

VERSION_NAME="$(grep -o 'android:versionName="[^"]*"' "$ROOT/AndroidManifest.xml" | head -1 | sed 's/.*="//;s/"//')"
VERSION_CODE="$(grep -o 'android:versionCode="[^"]*"' "$ROOT/AndroidManifest.xml" | head -1 | sed 's/.*="//;s/"//')"
OUT="$ROOT/build"

echo "[eink] 版本 $VERSION_NAME ($VERSION_CODE)"
rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/apk" "$ROOT/apk"

# 1. 资源编译 + 链接（同时生成 R.java）
"$BT/aapt2.exe" compile --dir "$(m "$ROOT/res")" -o "$(m "$OUT/res.zip")"
"$BT/aapt2.exe" link \
  -o "$(m "$OUT/base.apk")" \
  -I "$(m "$AJ")" \
  --manifest "$(m "$ROOT/AndroidManifest.xml")" \
  --min-sdk-version 19 --target-sdk-version 19 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" \
  --java "$(m "$OUT/gen")" \
  -A "$(m "$ROOT/assets")" \
  "$(m "$OUT/res.zip")"

# 2. javac（Java 8 语法，d8 负责脱糖到 API 19）
find "$ROOT/src" "$OUT/gen" -name '*.java' | while read -r f; do m "$f"; done > "$OUT/sources.txt"
if ! "$JDK/bin/javac" -encoding UTF-8 -source 8 -target 8 -nowarn -classpath "$(m "$AJ")" -d "$(m "$OUT/classes")" "@$(m "$OUT/sources.txt")" > "$OUT/javac.log" 2>&1; then
  echo "[eink] javac 失败："
  cat "$OUT/javac.log"
  exit 1
fi
grep -av "bootstrap class path\|obsolete\|bootstrap\|^注:" "$OUT/javac.log" | head -20 || true

# 3. d8 → classes.dex
find "$OUT/classes" -name '*.class' | while read -r f; do m "$f"; done > "$OUT/classes.txt"
"$JDK/bin/java" -cp "$(m "$BT/lib/d8.jar")" com.android.tools.r8.D8 \
  --release --min-api 19 --lib "$(m "$AJ")" \
  --output "$(m "$OUT/dex")" "@$(m "$OUT/classes.txt")"

# 4. 把 classes.dex 塞进 APK
( cd "$OUT" && python -c "
import zipfile
z = zipfile.ZipFile('base.apk', 'a', zipfile.ZIP_DEFLATED)
z.write('dex/classes.dex', 'classes.dex')
z.close()
" )

# 5. 对齐 + 签名（沿用项目同一把 keystore，方便日后覆盖升级）
"$BT/zipalign.exe" -f -p 4 "$(m "$OUT/base.apk")" "$(m "$OUT/aligned.apk")"
"$JDK/bin/java" -jar "$(m "$BT/lib/apksigner.jar")" sign \
  --ks "$(m "$KS")" --ks-pass pass:android --ks-key-alias androiddebugkey --key-pass pass:android \
  --min-sdk-version 19 --v1-signing-enabled true --v2-signing-enabled true \
  --out "$(m "$OUT/book-library-eink.apk")" "$(m "$OUT/aligned.apk")"

cp "$OUT/book-library-eink.apk" "$ROOT/apk/book-library-eink.apk"
"$JDK/bin/java" -jar "$(m "$BT/lib/apksigner.jar")" verify --print-certs "$ROOT/apk/book-library-eink.apk" | head -6
ls -l "$ROOT/apk/book-library-eink.apk"
echo "[eink] 完成：$ROOT/apk/book-library-eink.apk"
