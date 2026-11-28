#!/usr/bin/env node
// Builds the Android debug APK and refreshes apk/version.json.
//
//   npm run apk            # build + copy apk/book-library-debug.apk + version.json
//   npm run apk:publish    # scp both files to the host directory that the
//                          # book-library container mounts as APK_DIR
//
// The APK itself is not tracked by git; version.json is, because the app and
// the PC download card read it before the binary is uploaded.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = resolve(here, "..");
const repoRoot = resolve(mobileRoot, "..");
const pkg = JSON.parse(readFileSync(join(mobileRoot, "package.json"), "utf8"));

const APK_NAME = "book-library-debug.apk";
const isWin = process.platform === "win32";

function log(msg) {
  process.stdout.write(`[apk] ${msg}\n`);
}

// Gradle needs JDK 17+; Android Studio / AGP refuse to run on 8.
function resolveJavaHome() {
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, "bin"))) {
    return process.env.JAVA_HOME;
  }
  const roots = [
    "D:/java",
    "C:/Program Files/Java",
    "C:/Program Files/Eclipse Adoptium",
    "C:/Program Files/Microsoft",
    "/usr/lib/jvm",
    "/Library/Java/JavaVirtualMachines",
  ];
  const candidates = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const name of readdirSync(root)) {
      const dir = join(root, name);
      if (!existsSync(join(dir, "bin"))) continue;
      if (!existsSync(join(dir, "bin", isWin ? "java.exe" : "java"))) continue;
      const major = Number((name.match(/(?:jdk-?)?(\d+)/i) || [])[1] || 0);
      candidates.push({ dir, major });
    }
  }
  candidates.sort((a, b) => b.major - a.major);
  return candidates.length ? candidates[0].dir : "";
}

function ensureSdk() {
  const localProps = join(mobileRoot, "android", "local.properties");
  if (existsSync(localProps)) return;
  const sdk =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    (isWin ? "D:\\android-sdk" : "");
  if (!sdk || !existsSync(sdk)) {
    throw new Error(
      "未找到 Android SDK。请设置 ANDROID_HOME，或创建 mobile/android/local.properties 写入 sdk.dir=..."
    );
  }
  writeFileSync(localProps, `sdk.dir=${sdk.replace(/\\/g, "\\\\")}\n`);
  log(`wrote local.properties -> ${sdk}`);
}

function run(cmd, args, cwd, extraEnv = {}) {
  log(`$ ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
    shell: isWin,
  });
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

const javaHome = resolveJavaHome();
if (!javaHome) {
  throw new Error(
    "需要 JDK 17 及以上。请设置 JAVA_HOME 环境变量后重试。"
  );
}
log(`JAVA_HOME=${javaHome}`);
ensureSdk();

const env = { JAVA_HOME: javaHome };

run("npm", ["run", "build"], mobileRoot, env);
run("npx", ["cap", "sync", "android"], mobileRoot, env);

const androidDir = join(mobileRoot, "android");
const gradle = isWin ? "gradlew.bat" : "./gradlew";
run(gradle, ["assembleDebug", "--no-daemon"], androidDir, env);

const apkDir = join(androidDir, "app", "build", "outputs", "apk", "debug");
const built = existsSync(join(apkDir, APK_NAME))
  ? join(apkDir, APK_NAME)
  : join(apkDir, "app-debug.apk");
if (!existsSync(built)) {
  throw new Error(`未找到构建产物：${built}`);
}

const outDir = join(repoRoot, "apk");
mkdirSync(outDir, { recursive: true });
const outApk = join(outDir, APK_NAME);
copyFileSync(built, outApk);

const versionJson = {
  version: pkg.version,
  versionCode: pkg.androidVersionCode || 1,
  filename: APK_NAME,
  notes: Array.isArray(pkg.androidReleaseNotes) ? pkg.androidReleaseNotes : [],
  builtAt: new Date().toISOString(),
  size: statSync(outApk).size,
  sha256: sha256(outApk),
};
writeFileSync(
  join(outDir, "version.json"),
  JSON.stringify(versionJson, null, 2) + "\n"
);

log(`APK      ${outApk}`);
log(`version  ${versionJson.version} (code ${versionJson.versionCode})`);
log(`size     ${(versionJson.size / 1024 / 1024).toFixed(2)} MB`);
log(`sha256   ${versionJson.sha256}`);
log("完成。上传到宿主机：npm run apk:publish");
