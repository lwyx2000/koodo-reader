<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { api, getBase, setBase } from '../api'
import { APP_VERSION, APP_VERSION_CODE, checkUpdate, downloadAndInstall } from '../updater'
import { clearLocalData, pendingCounts } from '../db'
import { ping } from '../sync'
import { haptic } from '../haptics'
import { theme, toggleTheme } from '../theme'
import {
  SCAN_DELAY_OPTIONS, getScanDelay, setScanDelay,
  NEXT_SCAN_DELAY_OPTIONS, getNextScanDelay, setNextScanDelay
} from '../scanPrefs'
import { cacheSummary, clearAllCache } from '../reader/bookSource'
import { clearCoverCache } from '../reader/coverSource'
import { askConfirm } from '../ui/confirm'
import brandLogo from '../assets/logo-shijuan.png'

const props = defineProps({
  books: { type: Array, default: () => [] },
  online: { type: Boolean, default: false },
  serverTotal: { type: Number, default: null },
  lastSync: { type: String, default: '' },
  pending: { type: Number, default: 0 }
})
const emit = defineEmits(['sync', 'refresh', 'upgraded'])

const base = ref(getBase())
const result = ref('')
const testing = ref(false)
const info = ref(null)
const checking = ref(false)
const updating = ref(false)
const enriching = ref(false)
const uploads = ref(0)
const autoSync = ref(localStorage.getItem('booklib.autoSync') !== 'off')
const bookCache = ref({ count: 0, bytes: 0 })
const server = ref(null)
const storageFrom = ref('')
const storage = computed(() => server.value?.storage || {})
/** 这些路径属于哪台服务器：记下真正取到数据的地址，避免和本机目录混淆 */
const serverHost = computed(() => (storageFrom.value || base.value || '').replace(/^https?:\/\//, '').replace(/\/+$/, ''))

/* 提示统一从顶部弹出：页面很长时底部提示经常看不到 */
let toastTimer = null
function flash(text, ttl = 3000) {
  result.value = text
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    result.value = ''
    toastTimer = null
  }, ttl)
}

/** 进行中的提示不自动消失，避免闪一下就没 */
function setBusy(text) {
  if (toastTimer) {
    clearTimeout(toastTimer)
    toastTimer = null
  }
  result.value = text
}

async function copyPath(value) {
  if (!value) return
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(value)
    else throw new Error('no clipboard')
    haptic(6)
    flash('路径已复制')
  } catch (e) {
    flash('复制失败，长按路径可手动选择')
  }
}

onBeforeUnmount(() => {
  if (toastTimer) clearTimeout(toastTimer)
})

const ebookCount = computed(() => props.books.filter((b) => b.type === 'ebook').length)
const physicalCount = computed(() => props.books.filter((b) => b.type === 'physical').length)
const totalBytes = computed(() => props.books.reduce((sum, b) => sum + (b.type === 'ebook' ? Number(b.filesize || 0) : 0), 0))
const pcUrl = computed(() => {
  try {
    const url = new URL(getBase())
    return `${url.protocol}//${url.hostname}:8101/#/manager/home`
  } catch (e) {
    return 'http://192.168.3.53:8101/#/manager/home'
  }
})

function formatSize(bytes) {
  const n = Number(bytes || 0)
  if (!n) return '0 MB'
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
  return (n / 1024 / 1024).toFixed(1) + ' MB'
}

function formatTime(iso) {
  if (!iso) return '尚未同步'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '尚未同步'
  const diff = Date.now() - d.getTime()
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前'
  if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前'
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString().slice(0, 5)
}

async function test() {
  testing.value = true
  setBusy('测试中…')
  try {
    const ok = await ping()
    flash(ok ? '连接成功' : '连接失败：无法访问该地址')
  } catch (e) {
    flash('连接失败：' + e.message)
  } finally {
    testing.value = false
  }
}

function saveBase() {
  setBase(base.value.trim())
  flash('地址已保存')
  emit('sync')
}

async function check() {
  checking.value = true
  setBusy('正在检查更新…')
  try {
    // 手动检查跳过「忽略」记录：用户主动问了就照实告诉他服务端是哪个版本
    const found = await checkUpdate(true)
    info.value = found
    flash(found ? `发现新版本 ${found.version}` : `已是最新版本 v${APP_VERSION}`)
  } finally {
    checking.value = false
  }
}

async function update() {
  if (!info.value || updating.value) return
  updating.value = true
  setBusy('正在下载安装包…')
  try {
    await downloadAndInstall(info.value)
    flash('安装包已准备好，请按系统提示完成安装', 5000)
    emit('upgraded')
  } catch (e) {
    flash('更新失败：' + e.message)
  } finally {
    updating.value = false
  }
}

function toggleAuto() {
  localStorage.setItem('booklib.autoSync', autoSync.value ? 'on' : 'off')
  haptic(8)
}

const scanDelay = ref(getScanDelay())
const scanDelayLabel = computed(() =>
  scanDelay.value > 0 ? `扫到后 ${scanDelay.value} 秒自动入库` : '扫到后立即入库'
)

/** 点选等待时间：不用输入框，直接点按钮 */
function pickScanDelay(seconds) {
  scanDelay.value = setScanDelay(seconds)
  haptic(6)
  flash(scanDelay.value > 0 ? `已设为 ${scanDelay.value} 秒后入库` : '已设为立即入库')
}

const nextDelay = ref(getNextScanDelay())
const nextDelayLabel = computed(() =>
  nextDelay.value > 0 ? `扫完 ${nextDelay.value} 秒后自动继续` : '手动点继续'
)

/** 点选「继续扫下一本」的等待秒数：0 为手动继续 */
function pickNextDelay(seconds) {
  nextDelay.value = setNextScanDelay(seconds)
  haptic(6)
  flash(nextDelay.value > 0 ? `已设为 ${nextDelay.value} 秒后自动继续` : '已设为手动继续')
}

function openPc() {
  const bridge = window.BookLibraryAndroid
  if (bridge && typeof bridge.openUrl === 'function') bridge.openUrl(pcUrl.value)
  else window.open(pcUrl.value, '_blank')
}

/** 批量从 EPUB 文件补书名/作者/出版社/封面，多轮处理直到补全 */
async function enrichAllMeta() {
  if (enriching.value) return
  enriching.value = true
  setBusy('准备补全…')
  try {
    let total = 0
    let failed = 0
    let first = true
    for (let round = 0; round < 20; round += 1) {
      const res = await api.enrichAll('missing', 50)
      if (first) {
        if (!res.total) {
          flash('没有需要补信息的书，封面已经很齐')
          return
        }
        first = false
      }
      total += res.updated || 0
      failed += res.failed || 0
      setBusy(`同步中 ${Math.min(res.scanned || 0, res.total || 0)}/${res.total || 0}…`)
      if (!res.remaining) break
    }
    emit('refresh')
    emit('sync')
    flash(total ? `已补全 ${total} 本${failed ? `（${failed} 本失败）` : ''}` : '文件里的信息与现有记录一致', 5000)
  } catch (e) {
    flash('批量补全失败：' + (e.message || '请确认已连接后端'))
  } finally {
    enriching.value = false
  }
}

async function resetLocal() {
  const ok = await askConfirm({
    title: '清空本机缓存',
    message: '清空本机缓存？\n\n会删除本机离线副本并重新从后端拉取，不会删除服务器上的书。',
    okText: '清空',
    danger: true
  })
  if (!ok) return
  await clearLocalData()
  setBusy('本机缓存已清空，正在重新拉取…')
  emit('refresh')
  emit('sync')
}

async function clearBookCache() {
  const ok = await askConfirm({
    title: '清空阅读缓存',
    message: '清空已缓存的电子书文件与封面？\n\n下次打开时重新从服务器下载，不会影响书库记录。',
    okText: '清空',
    danger: true
  })
  if (!ok) return
  await clearAllCache()
  await clearCoverCache()
  await refreshBookCache()
  flash('阅读缓存已清空')
  haptic(8)
}

async function refreshBookCache() {
  try {
    bookCache.value = await cacheSummary()
  } catch (e) {
    /* ignore */
  }
}

onMounted(async () => {
  try {
    const counts = await pendingCounts()
    uploads.value = counts.uploads
  } catch (e) {
    /* ignore */
  }
  await refreshBookCache()
  const infoNow = await checkUpdate()
  if (infoNow) info.value = infoNow
  try {
    server.value = await api.info()
    storageFrom.value = getBase()
  } catch (e) {
    /* 老版本服务端没有 storage 字段，保持空即可 */
  }
})
</script>

<template>
  <div class="me">
    <transition name="toast">
      <div v-if="result" class="top-toast" @click="result = ''">{{ result }}</div>
    </transition>

    <section class="me-hero">
      <div class="me-logo">
        <img :src="brandLogo" alt="拾卷" />
      </div>
      <div class="me-hero-text">
        <b>拾卷</b>
        <span>v{{ APP_VERSION }} · build {{ APP_VERSION_CODE }}</span>
      </div>
      <span class="conn-pill" :class="{ on: online }">{{ online ? '已连接' : '离线' }}</span>
    </section>

    <div class="me-stats">
      <div class="me-stat"><b>{{ books.length }}</b><span>全部</span></div>
      <div class="me-stat"><b>{{ ebookCount }}</b><span>电子书</span></div>
      <div class="me-stat"><b>{{ physicalCount }}</b><span>实体书</span></div>
      <div class="me-stat"><b>{{ formatSize(totalBytes) }}</b><span>电子书容量</span></div>
    </div>

    <h3>服务器存储位置</h3>
    <div class="me-card">
      <button class="me-row path-row" @click="copyPath(storage.dataDir)">
        <span>电子书目录</span>
        <span class="me-value path">{{ storage.dataDir || '未上报' }}</span>
      </button>
      <button class="me-row path-row" @click="copyPath(storage.metaDir)">
        <span>书库数据</span>
        <span class="me-value path">{{ storage.metaDir || '未上报' }}</span>
      </button>
      <button class="me-row path-row" @click="copyPath(storage.db)">
        <span>数据库文件</span>
        <span class="me-value path">{{ storage.db || '未上报' }}</span>
      </button>
      <button class="me-row path-row" @click="copyPath(storage.apk)">
        <span>安装包目录</span>
        <span class="me-value path">{{ storage.apk || '未上报' }}</span>
      </button>
      <p class="muted" style="margin: 8px 0 0">
        <template v-if="storage.dataDir">
          以上是书库服务所在服务器<template v-if="serverHost">（{{ serverHost }}）</template>上的真实路径，手机里只保留离线副本。点一行可复制。
        </template>
        <template v-else>
          书库服务没有上报存储路径，多半是服务器上的服务版本较旧，更新后这里就会显示宿主机目录。
        </template>
      </p>
      <p v-if="storage.dataDir && !storage.onHost" class="muted" style="margin: 4px 0 0">
        未检测到宿主目录映射，显示的是服务进程内的路径。
      </p>
    </div>

    <h3>同步</h3>
    <div class="me-card">
      <div class="me-row">
        <span>后端地址</span>
        <span class="me-value">{{ base.replace(/^https?:\/\//, '') }}</span>
      </div>
      <input v-model="base" class="me-input" placeholder="http://192.168.3.53:8102" inputmode="url" />
      <div class="me-actions">
        <button class="btn sm" :disabled="testing" @click="test">{{ testing ? '测试中…' : '测试连接' }}</button>
        <button class="btn sm primary" @click="saveBase">保存地址</button>
      </div>
      <div class="me-row" style="margin-top: 12px">
        <span>上次同步</span>
        <span class="me-value">{{ formatTime(lastSync) }}</span>
      </div>
      <div class="me-row">
        <span>待同步</span>
        <span class="me-value">{{ pending }} 项<span v-if="uploads"> · {{ uploads }} 个文件待传</span></span>
      </div>
      <div class="me-row">
        <span>云端藏书</span>
        <span class="me-value">{{ serverTotal === null ? '—' : serverTotal + ' 本' }}</span>
      </div>
      <label class="me-switch">
        <span>自动同步（前台每 60 秒）</span>
        <input v-model="autoSync" type="checkbox" @change="toggleAuto" />
        <i></i>
      </label>
      <button class="btn primary" style="width: 100%; margin-top: 12px" @click="emit('sync')">立即同步</button>
      <button
        class="btn"
        style="width: 100%; margin-top: 8px"
        :disabled="enriching"
        title="从 EPUB 文件里补书名、作者、出版社与封面，只填空缺，不影响已有信息"
        @click="enrichAllMeta"
      >{{ enriching ? '补全中…' : '批量补全书籍信息' }}</button>
      <p class="muted" style="margin: 8px 0 0">批量补全会读取服务器上的 EPUB 文件，书名、作者、出版社等只补空缺，不会覆盖你已填的内容。</p>
    </div>

    <h3>阅读与外观</h3>
    <div class="me-card">
      <label class="me-switch">
        <span>夜间模式</span>
        <input type="checkbox" :checked="theme === 'night'" @change="toggleTheme" />
        <i></i>
      </label>
      <div class="me-row">
        <span>电子书离线缓存</span>
        <span class="me-value">{{ bookCache.count }} 个 · {{ formatSize(bookCache.bytes) }}</span>
      </div>
      <button class="btn sm" :disabled="!bookCache.count" @click="clearBookCache">清空阅读缓存</button>
      <p class="muted" style="margin: 10px 0 0">打开过的电子书会自动存到本机，断网也能继续读；阅读进度会同步到后端。</p>
    </div>

    <h3>扫码入库</h3>
    <div class="me-card">
      <div class="me-row">
        <span>扫到条码后</span>
        <span class="me-value">{{ scanDelayLabel }}</span>
      </div>
      <div class="seg" role="radiogroup" aria-label="扫码入库等待时间">
        <button
          v-for="opt in SCAN_DELAY_OPTIONS"
          :key="opt"
          class="seg-btn"
          :class="{ on: scanDelay === opt }"
          role="radio"
          :aria-checked="scanDelay === opt"
          @click="pickScanDelay(opt)"
        >
          {{ opt === 0 ? '立即' : opt + ' 秒' }}
        </button>
      </div>
      <p class="muted" style="margin: 10px 0 0">
        扫到条码后先停一下再自动入库，这段时间点「取消」就能放弃；后台同时在查书，不会多等。
      </p>
    </div>

    <div class="me-card">
      <div class="me-row">
        <span>扫完一本后</span>
        <span class="me-value">{{ nextDelayLabel }}</span>
      </div>
      <div class="seg" role="radiogroup" aria-label="继续下一本等待时间">
        <button
          v-for="opt in NEXT_SCAN_DELAY_OPTIONS"
          :key="opt"
          class="seg-btn"
          :class="{ on: nextDelay === opt }"
          role="radio"
          :aria-checked="nextDelay === opt"
          @click="pickNextDelay(opt)"
        >
          {{ opt === 0 ? '手动' : opt + ' 秒' }}
        </button>
      </div>
      <p class="muted" style="margin: 10px 0 0">
        入库成功后自动倒计时扫下一本，连续录入不用每本都点「继续」。扫到重复的书只提示、不中断扫描，会一样继续。选「手动」则停在结果页，由你自己点继续。
      </p>
    </div>

    <h3>版本与升级</h3>
    <div class="me-card">
      <div class="me-row">
        <span>当前版本</span>
        <span class="me-value">v{{ APP_VERSION }}（{{ APP_VERSION_CODE }}）</span>
      </div>
      <div class="me-row">
        <span>最新版本</span>
        <span class="me-value">{{ info ? 'v' + info.version : '点击检查' }}</span>
      </div>
      <p v-if="info" class="me-notes">{{ Array.isArray(info.notes) ? info.notes.join('；') : info.notes }}</p>
      <div class="me-actions">
        <button class="btn sm" :disabled="checking" @click="check">{{ checking ? '检查中…' : '检查更新' }}</button>
        <button v-if="info" class="btn sm primary" :disabled="updating" @click="update">{{ updating ? '下载中…' : '立即升级' }}</button>
      </div>
      <p class="muted" style="margin: 10px 0 0">安装包由局域网服务器分发，支持应用内直接升级。</p>
    </div>

    <h3>更多</h3>
    <div class="me-card">
      <button class="me-link" @click="openPc">
        <span>在电脑上打开书架</span>
        <span class="me-value">{{ pcUrl.replace(/^https?:\/\//, '') }} ›</span>
      </button>
      <button class="me-link" @click="resetLocal">
        <span>清空本机缓存</span>
        <span class="me-value">重新拉取 ›</span>
      </button>
    </div>

    <p class="me-foot">纸色 · 墨色 · 赭石</p>
  </div>
</template>
