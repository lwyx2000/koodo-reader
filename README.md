# 书籍管理库

电子书 + 实体书统一管理，手机 APK 离线缓存、回到局域网后同步。原 Koodo 阅读器保持独立运行，本项目只做管理与下载。

## 目录
- `server/`：纯 Python 标准库实现的 API（SQLite 元数据 + 文件服务 + ISBN 查询）
- `deploy/`：53 上的 docker-compose 配置
- `mobile/`：Vue3 + Vite + Capacitor 手机端，`mobile/android/` 是已生成好的 Android 工程代码

## 已部署的网关
- 地址：`http://192.168.3.53:8102`
- 容器：`book-library-api`，网络 `10.89.0.0/24`
- 数据目录（宿主）：
  - `/mnt/mydatac/ebook`：电子书文件
  - `/mnt/mydatac/book-library-meta`：`library.db`（含实体书）与缓存封面
  - `/mnt/mydatac/book-library-apk`：APK 安装包与 `version.json`

### 主要接口
- `GET /`：网页下载页（APK 下载入口 + 藏书统计）
- `GET /api`：JSON 接口索引
- `GET /api/health`
- `GET /api/stats`：电子书/实体书、状态、标签、近 6 个月新增、容量统计
- `GET /api/app/version`：APK 版本信息（含文件大小、SHA256、下载链接）
- `GET /download/book-library-debug.apk`：下载 APK
- `GET /api/books?type=all|ebook|physical&since=<ISO>`
- `POST /api/books` / `POST /api/sync`：新增/更新/删除与增量同步
- `DELETE /api/books/:id`
- `GET /api/isbn/:isbn`：查图书元数据（公开 ISBN 检索接口优先，豆瓣页面兜底，结果缓存）
- `GET /api/files/:filename?download=1`：下载电子书（支持 Range）
- `POST /api/upload/:filename`：原始字节上传电子书（单文件上限 500MB）

## 手机端
```bash
cd mobile
npm install
npm run dev          # 浏览器调试
npm run build        # 生成 dist
npm run cap:sync     # 构建并同步到 android/
```

功能：
- 三个菜单：电子书 / 实体书 / 汇总
- 右下角 ＋：扫码导入实体书（EAN-13 条码 + QR，原生 ML Kit，离线识别）、选择文件导入电子书
- 电子书可下载到手机（原生端写入 Downloads/Documents 并可调起分享）
- 数据先存 IndexedDB；回到局域网点顶部「同步」上传，服务端按 `updated_at` 晚写覆盖

默认网关写在 `mobile/src/api.js`，APK 内可在「设置」里改。

## 编译 APK（在其他机器上）
`mobile/android/` 已生成，但 `capacitor.settings.gradle` 引用 `../node_modules/...`，所以**必须先安装前端依赖**，否则其它机器 Gradle Sync 会失败。

编译机要求：
1. Node.js 20+
2. JDK 17
3. Android SDK Platform 36 / Build Tools（Android Studio Otter 或命令行 SDK 均可）

步骤：
```bash
cd mobile
npm install
npm run cap:sync
cd android
./gradlew assembleDebug
```
输出：`mobile/android/app/build/outputs/apk/debug/app-debug.apk`

Android Studio 方式：先在 `mobile/` 执行 `npm install && npm run cap:sync`，再打开 `mobile/android`，等待 Gradle Sync 后 `Build > Build Bundle(s) / APK(s) > Build APK(s)`。`cap sync` 不能省略，否则 `app/src/main/assets/public` 没有网页产物，编译出的 APK 会没有界面。

已确认工程内没有本机绝对路径；`node_modules` 不入库，属于标准可移植依赖。

已配置的原生项：
- `minSdkVersion = 26`，`targetSdk = 36`，`compileSdk = 36`
- `CAMERA` 权限、`usesCleartextTraffic=true`（允许访问局域网 HTTP 网关）
- ML Kit 条码模型依赖 `barcode`，扫码用本地模型，不依赖 Google Play 服务
- `REQUEST_INSTALL_PACKAGES` 与 FileProvider 缓存路径，供 App 内更新安装 APK

## APK 分发与更新
本机只生成 Android 工程代码，不附带编译好的 APK。部署流程：
1. 在其它机器编译 `app-debug.apk`。
2. 复制为宿主目录：`/mnt/mydatac/book-library-apk/book-library-debug.apk`。
3. 修改 `/mnt/mydatac/book-library-apk/version.json`，`versionCode` 必须大于 APK 内置版本。
4. 打开 `http://192.168.3.53:8102/` 即可看到下载入口与统计页。

手机端行为：
- 启动后自动检查更新；设置页也可手动检查。
- 发现新版本后点击「更新」，App 下载 APK 并调用系统安装器。
- 安卓 8+ 首次安装需要用户允许「安装未知应用」权限。

## 图书信息来源
- `https://books.conanxin.com/api/search?q={isbn}`（GitHub 开源项目 book-id-search 的公开接口，免费无 key，只接受精确 ISBN 命中）
- 兜底：`https://book.douban.com/isbn/{isbn}`（解析 JSON-LD / og meta，封面带 Referer 下载到本地）
- 接口都不保证长期稳定；结果落 SQLite 缓存，查不到时可在 App 里手动填写。
