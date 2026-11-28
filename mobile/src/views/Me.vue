<script setup>
import { ref, computed, onMounted } from 'vue'
import { api, getBase, setBase } from '../api'
import { APP_VERSION, APP_VERSION_CODE, checkUpdate, downloadAndInstall } from '../updater'
import { clearLocalData, pendingCounts } from '../db'
import { ping } from '../sync'
import { haptic } from '../haptics'
import { theme, toggleTheme } from '../theme'
import { cacheSummary, clearAllCache } from '../reader/bookSource'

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
const uploads = ref(0)
const autoSync = ref(localStorage.getItem('booklib.autoSync') !== 'off')
const bookCache = ref({ count: 0, bytes: 0 })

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
  result.value = '测试中…'
  try {
    const ok = await ping()
    result.value = ok ? '连接成功' : '连接失败：无法访问该地址'
  } catch (e) {
    result.value = '连接失败：' + e.message
  } finally {
    testing.value = false
  }
}

function saveBase() {
  setBase(base.value.trim())
  result.value = '地址已保存'
  emit('sync')
}

async function check() {
  checking.value = true
  result.value = '正在检查更新…'
  try {
    const found = await checkUpdate()
    info.value = found
    result.value = found ? `发现新版本 ${found.version}` : `已是最新版本 v${APP_VERSION}`
  } finally {
    checking.value = false
  }
}

async function update() {
  if (!info.value || updating.value) return
  updating.value = true
  result.value = '正在下载安装包…'
  try {
    await downloadAndInstall(info.value)
    result.value = '安装包已准备好，请按系统提示完成安装'
    emit('upgraded')
  } catch (e) {
    result.value = '更新失败：' + e.message
  } finally {
    updating.value = false
  }
}

function toggleAuto() {
  localStorage.setItem('booklib.autoSync', autoSync.value ? 'on' : 'off')
  haptic(8)
}

function openPc() {
  const bridge = window.BookLibraryAndroid
  if (bridge && typeof bridge.openUrl === 'function') bridge.openUrl(pcUrl.value)
  else window.open(pcUrl.value, '_blank')
}

async function resetLocal() {
  if (!confirm('清空本机缓存？\n\n会删除本机离线副本并重新从后端拉取，不会删除服务器上的书。')) return
  await clearLocalData()
  result.value = '本机缓存已清空，正在重新拉取…'
  emit('refresh')
  emit('sync')
}

async function clearBookCache() {
  if (!confirm('清空已缓存的电子书文件？\n\n下次阅读时重新从服务器下载，不会影响书库记录。')) return
  await clearAllCache()
  await refreshBookCache()
  result.value = '阅读缓存已清空'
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
})
</script>

<template>
  <div class="me">
    <section class="me-hero">
      <div class="me-logo">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
          <path d="M9 7h7M9 11h5" />
        </svg>
      </div>
      <div class="me-hero-text">
        <b>书籍管理库</b>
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

    <p v-if="result" class="notice" style="margin-top: 14px">{{ result }}</p>
    <p class="me-foot">纸色 · 墨色 · 赭石</p>
  </div>
</template>
