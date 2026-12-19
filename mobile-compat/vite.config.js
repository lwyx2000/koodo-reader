import { createReadStream, existsSync, statSync } from 'node:fs'
import { cpSync, readFileSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import legacy from '@vitejs/plugin-legacy'

// Single source of truth for the app version: package.json.
// build.gradle reads the same file, so the APK and the in-app check agree.
const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
)

const ROOT = fileURLToPath(new URL('.', import.meta.url))

// 兼容版用的是 pdfjs-dist 2.x，中文字体/CMap 需要单独的字库文件：
// 打包时把 node_modules/pdfjs-dist 下的 cmaps、standard_fonts 拷进 dist/pdfjs，
// 开发服务器则直接从 node_modules 提供，保证 PDF 里的中文不缺字。
const PDFJS_ASSET_DIRS = ['cmaps', 'standard_fonts']
const PDFJS_MIME = {
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}

function pdfjsAssets() {
  const srcRoot = resolve(ROOT, 'node_modules/pdfjs-dist')
  return {
    name: 'copy-pdfjs-assets',
    closeBundle() {
      const outRoot = resolve(ROOT, 'dist/pdfjs')
      for (const dir of PDFJS_ASSET_DIRS) {
        const from = join(srcRoot, dir)
        if (!existsSync(from)) continue
        cpSync(from, join(outRoot, dir), { recursive: true })
      }
    },
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        let rel = ''
        try {
          rel = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, '')
        } catch (e) {
          return next()
        }
        const fp = resolve(srcRoot, rel)
        if (!fp.startsWith(srcRoot + sep) || !existsSync(fp) || !statSync(fp).isFile()) {
          return next()
        }
        res.setHeader('Content-Type', PDFJS_MIME[extname(fp).toLowerCase()] || 'application/octet-stream')
        createReadStream(fp).pipe(res)
      })
    }
  }
}

// 兼容版分两套产物：
// - 现代 WebView（Chrome 64+）走原生 ESM；
// - Android 4.4/老 WebView 由内置 Crosswalk 内核（Chromium 53）打开，走 legacy SystemJS 包 + core-js 垫片。
// 判定与安卓端 LauncherActivity 一致（系统 WebView < Chrome 64 进 Crosswalk 壳）。
const legacyPlugin = legacy({
  targets: ['chrome >= 53'],
  modernTargets: ['chrome >= 64', 'chromeAndroid >= 64', 'safari >= 12', 'firefox >= 67', 'edge >= 79'],
  renderLegacyChunks: true,
  polyfills: true,
  modernPolyfills: false
})

export default defineConfig({
  plugins: [vue(), legacyPlugin, pdfjsAssets()],
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_VERSION_CODE__: JSON.stringify(pkg.androidVersionCode || 1)
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // 兼容版要跑在老设备（Android 6 起）上，系统 WebView 可能很旧：
    // 语法降到 ES2015，去掉可选链/空值合并（Chrome 80+ 才有），
    // 避免旧 WebView 解析失败导致白屏。
    target: 'es2015',
    cssTarget: 'chrome53',
  },
  server: { host: '0.0.0.0', port: 5174 }
})
