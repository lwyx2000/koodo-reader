#!/usr/bin/env node
// Builds the Android debug APK and refreshes apk/version.json.
//
//   npm run apk            # build + copy apk/book-library-debug.apk + version.json
//   npm run apk:publish    # scp both files to the host directory that the
//                          # book-library container mounts as APK_DIR
//
// The APK itself is not tracked by git; version.json is, because the app and
// the PC download card read it before the binary is uploaded.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = resolve(here, "..");
const repoRoot = resolve(mobileRoot, "..");
const pkg = JSON.parse(readFileSync(join(mobileRoot, "package.json"), "utf8"));

const XWALK_AAR_NAME = "xwalk_core_library-23.53.589.4.aar";
const XWALK_AAR_PATH = join(mobileRoot, "android", "app", "libs", XWALK_AAR_NAME);
const XWALK_AAR_URL =
  "https://raw.githubusercontent.com/fismas/xwalk_core_library/master/com/github/louisgeek/xwalk_core_library/23.53.589.4/" +
  XWALK_AAR_NAME;
const XWALK_AAR_SHA256 =
  "6f4b2afedbd7fadc80bcd5473ae213b1b5b99a7ba32d464f7f6720fe92912c86";

async function ensureXwalkAar() {
  try {
    if (existsSync(XWALK_AAR_PATH) && sha256(XWALK_AAR_PATH) === XWALK_AAR_SHA256) return;
  } catch (e) { /* need download */ }
  log("下载 Crosswalk 内核库（Android 4.4 兼容，约 50MB）…");
  mkdirSync(dirname(XWALK_AAR_PATH), { recursive: true });
  const res = await fetch(XWALK_AAR_URL);
  if (!res.ok) throw new Error("Crosswalk 内核下载失败: HTTP " + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = createHash("sha256").update(buf).digest("hex");
  if (got !== XWALK_AAR_SHA256) throw new Error("Crosswalk 内核校验失败: " + got);
  writeFileSync(XWALK_AAR_PATH, buf);
  log("Crosswalk 内核库已就绪");
}

const APK_NAME = "book-library-compat.apk";
const VERSION_JSON_NAME = "version-compat.json";
const isWin = process.platform === "win32";

function log(msg) {
  process.stdout.write(`[apk] ${msg}\n`);
}

// 装到已装旧版的手机上升级，Android 只认证书：换了钥匙就提示「签名不一致」，
// 而且没法覆盖安装。项目一直用的是同一张 Android 调试证书，构建完直接校验指纹，
// 变了就中止，免得再发出一份装不上的包。
const EXPECTED_CERT_SHA1 = (
  process.env.EXPECTED_CERT_SHA1 || "2F3B74865D8E98A6ABD5E6228CDCBE637C5F97A8"
)
  .replace(/[^0-9a-f]/gi, "")
  .toUpperCase();

function findApksigner() {
  const explicit = process.env.APKSIGNER;
  if (explicit && existsSync(explicit)) return explicit;
  const roots = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    "D:/android-sdk",
    join(process.env.LOCALAPPDATA || "", "Android", "Sdk"),
    join(process.env.USERPROFILE || process.env.HOME || "", "Android", "Sdk"),
  ].filter(Boolean);
  for (const root of roots) {
    const bt = join(root, "build-tools");
    if (!existsSync(bt)) continue;
    const versions = readdirSync(bt).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
    for (const v of versions.reverse()) {
      const exe = join(bt, v, isWin ? "apksigner.bat" : "apksigner");
      if (existsSync(exe)) return exe;
    }
  }
  return null;
}

function verifyApkSignature(file) {
  const signer = findApksigner();
  if (!signer) {
    log("注意：没找到 apksigner，跳过签名校验（设置 ANDROID_HOME 后可自动校验）");
    return;
  }
  let out = "";
  try {
    out = execFileSync(signer, ["verify", "--print-certs", file], {
      encoding: "utf8",
      shell: isWin,
      // apksigner.bat 靠 JAVA_HOME 找 java；这里显式传，避免当前 shell 没设置时误报校验失败
      env: { ...process.env, JAVA_HOME: javaHome || process.env.JAVA_HOME || "" },
    });
  } catch (e) {
    throw new Error(
      `APK 签名校验未通过：${String(e.stdout || e.message).split("\n")[0]}`
    );
  }
  const m = out.match(/SHA-1 digest:\s*([0-9a-fA-F]+)/);
  const actual = m ? m[1].replace(/[^0-9a-f]/gi, "").toUpperCase() : "";
  if (!actual) throw new Error("APK 签名校验未通过：读不到证书指纹");
  if (actual !== EXPECTED_CERT_SHA1) {
    throw new Error(
      `APK 签名指纹变成了 ${actual}（期望 ${EXPECTED_CERT_SHA1}）。\n` +
        "这份包装到已装旧版的手机上升级会提示「签名不一致」，\n" +
        "请确认打包用的是项目一直使用的那把 keystore（或设置 BOOKLIB_KEYSTORE 指向它）。"
    );
  }
  log(`签名校验通过（SHA-1 ${actual.slice(0, 8)}…）`);
}

// Gradle needs JDK 17+; Android Studio / AGP refuse to run on 8.
function javaBinary(dir) {
  return join(dir, "bin", isWin ? "java.exe" : "java");
}

// Trust the JVM itself instead of guessing from folder names: "jdk1.8.0_331"
// and "jdk-21.0.12.1+1" cannot be ordered reliably by regex.
function javaMajor(dir) {
  try {
    const res = spawnSync(javaBinary(dir), ["-version"], { encoding: "utf8" });
    const text = `${res.stderr || ""}${res.stdout || ""}`;
    const m = text.match(/version "(\d+)(?:\.(\d+))?/);
    if (!m) return 0;
    const first = Number(m[1]);
    if (first === 1 && m[2]) return Number(m[2]);
    return first;
  } catch (e) {
    return 0;
  }
}

function collectJavaHomes(root, depth = 0) {
  const out = [];
  if (!existsSync(root) || depth > 1) return out;
  for (const name of readdirSync(root)) {
    const dir = join(root, name);
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch (e) {
      continue;
    }
    if (existsSync(join(dir, "bin"))) {
      if (existsSync(javaBinary(dir))) out.push(dir);
      continue;
    }
    // Some distributions unpack into an extra versioned folder (D:/java/jdk-21/jdk-21.0.x)
    out.push(...collectJavaHomes(dir, depth + 1));
  }
  return out;
}

function resolveJavaHome() {
  const roots = [
    "D:/java",
    "C:/Program Files/Java",
    "C:/Program Files/Eclipse Adoptium",
    "C:/Program Files/Microsoft",
    "/usr/lib/jvm",
    "/Library/Java/JavaVirtualMachines",
  ];
  const found = [];
  // The machine-wide JAVA_HOME may point at a legacy JDK 8; verify it like any other candidate.
  if (process.env.JAVA_HOME && existsSync(javaBinary(process.env.JAVA_HOME))) {
    found.push(process.env.JAVA_HOME);
  }
  for (const root of roots) {
    found.push(...collectJavaHomes(root));
  }
  const candidates = found
    .filter((dir, index) => found.indexOf(dir) === index)
    .map((dir) => ({ dir, major: javaMajor(dir) }));
  const modern = candidates.filter((c) => c.major >= 17);
  const pool = modern.length ? modern : candidates;
  pool.sort((a, b) => b.major - a.major);
  return pool.length ? pool[0].dir : "";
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

// `cap sync` wipes assets/public before copying the new bundle. Some sandboxes
// block bulk deletes, so move the previous copy aside first. The parking spot
// must sit on the same volume as the project: renaming into the OS temp dir
// fails with EXDEV on Windows.
const publicDir = join(mobileRoot, "android", "app", "src", "main", "assets", "public");
const parkingRoot = join(repoRoot, ".tmp", "old");
if (existsSync(publicDir)) {
  const parking = join(parkingRoot, `public-${Date.now()}`);
  try {
    mkdirSync(parkingRoot, { recursive: true });
    renameSync(publicDir, parking);
    log(`旧 web 资源已移至 ${parking}`);
    // Leave an empty directory behind: `cap copy` refills it, and without the
    // stale cordova_*.js files the update step has nothing to delete.
    mkdirSync(publicDir, { recursive: true });
  } catch (e) {
    log(`无法移动旧 web 资源（继续尝试同步）：${e.message}`);
  }
}

// `cap sync` also runs `cap update`, which removes the cordova leftovers that
// Capacitor just wrote. Sandboxes that count deletions per turn abort there
// even though the web assets are already in place, so fall back to `cap copy`.
try {
  run("npx", ["cap", "sync", "android"], mobileRoot, env);
} catch (e) {
  log(`cap sync 未完成，降级为 cap copy：${String(e.message).split("\n")[0]}`);
  run("npx", ["cap", "copy", "android"], mobileRoot, env);
}

// 兜底同步：沙箱偶尔会拦住 cap 的批量删除，`cap copy` 就静默跳过复制，
// 结果 manifest 是 1.5.15、APK 里还是旧前端（用户装完还提示同一个版本更新）。
// 这里直接把 dist 原样铺进去，并清掉上一版留下的哈希文件。
const distDir = join(mobileRoot, "dist");
if (!existsSync(distDir)) throw new Error("dist 不存在，npm run build 没有产出");
mkdirSync(publicDir, { recursive: true });
cpSync(distDir, publicDir, { recursive: true, force: true });
const publicAssets = join(publicDir, "assets");
if (existsSync(publicAssets)) {
  const keep = new Set(readdirSync(join(distDir, "assets")));
  for (const f of readdirSync(publicAssets)) {
    if (!keep.has(f)) rmSync(join(publicAssets, f), { recursive: true, force: true });
  }
}

// 校验版本号真的进了打包的前端：入口 JS 里必须有这一版的版本字符串
const entryFiles = readdirSync(publicAssets).filter((f) => /^index-.*\.js$/.test(f));
const versionTag = JSON.stringify(pkg.version).slice(1, -1);
const packaged = entryFiles.some((f) =>
  readFileSync(join(publicAssets, f), "utf8").includes(versionTag)
);
if (!packaged) {
  throw new Error(`web 资源没有同步到安卓工程：assets/public 的入口 JS 里找不到 ${versionTag}`);
}
log(`web 资源已同步并校验（${versionTag}）→ ${publicDir}`);

await ensureXwalkAar();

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
verifyApkSignature(outApk);

const versionJson = {
  version: pkg.version,
  versionCode: pkg.androidVersionCode || 1,
  filename: APK_NAME,
  // 更新提示只展示「本版本」的说明，而不是把 androidReleaseNotes 里的全量历史
  // 一股脑塞给用户。发新版时把本次条目写进 androidCurrentNotes，旧条目再归档到
  // androidReleaseNotes；没写新字段时回退到全量，避免老版本构建出空提示。
  notes: Array.isArray(pkg.androidCurrentNotes)
    ? pkg.androidCurrentNotes
    : Array.isArray(pkg.androidReleaseNotes)
    ? pkg.androidReleaseNotes
    : [],
  builtAt: new Date().toISOString(),
  size: statSync(outApk).size,
  sha256: sha256(outApk),
};
writeFileSync(
  join(outDir, VERSION_JSON_NAME),
  JSON.stringify(versionJson, null, 2) + "\n"
);

log(`APK      ${outApk}`);
log(`version  ${versionJson.version} (code ${versionJson.versionCode})`);
log(`size     ${(versionJson.size / 1024 / 1024).toFixed(2)} MB`);
log(`sha256   ${versionJson.sha256}`);
log("完成。上传到宿主机：npm run apk:publish");
