# 书籍管理库

电子书 + 实体书统一管理，手机 APK 离线缓存、回到局域网后同步。原 Koodo 阅读器保持独立运行，本项目只做管理与下载。

## 目录
- `server/`：纯 Python 标准库实现的 API（SQLite 元数据 + 文件服务 + ISBN 查询）
- `deploy/`：53 上的 docker-compose 配置
- `mobile/`：Vue3 + Vite + Capacitor 手机端，`mobile/android/` 是已生成好的 Android 工程代码

## 已部署的网关
- 地址：`http://192.168.3.53:8102`
- 容器：`book-library-api`，网络 `10.89.0.0/24`
- 数据目录（宿主）：`/mnt/mydatac/ebook`
  - 电子书文件：直接放在该目录
  - `library.db`：SQLite 元数据（含实体书）
  - `covers/`：缓存的图书封面

### 主要接口
- `GET /api/health`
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
已生成 `mobile/android/` 工程，编译机只需：
1. Android Studio Otter（2025.2.1）+ JDK 17 + Android SDK Platform 36 / Build Tools
2. 打开 `mobile/android`，等待 Gradle Sync
3. `Build > Build Bundle(s) / APK(s) > Build APK(s)`
   输出：`mobile/android/app/build/outputs/apk/debug/app-debug.apk`

或命令行：
```bash
cd mobile/android
./gradlew assembleDebug
```

已配置的原生项：
- `minSdkVersion = 26`，`targetSdkVersion = 36`
- `CAMERA` 权限、`usesCleartextTraffic=true`（允许访问局域网 HTTP 网关）
- ML Kit 条码模型依赖 `barcode`
- 扫码限制 EAN-13 / EAN-8 / UPC-A / QR，使用 `startScan()` + 本地 ML Kit 模型，不依赖 Google Play 服务

## 图书信息来源
- `https://books.conanxin.com/api/search?q={isbn}`（GitHub 开源项目 book-id-search 的公开接口，免费无 key，只接受精确 ISBN 命中）
- 兜底：`https://book.douban.com/isbn/{isbn}`（解析 JSON-LD / og meta，封面带 Referer 下载到本地）
- 接口都不保证长期稳定；结果落 SQLite 缓存，查不到时可在 App 里手动填写。
