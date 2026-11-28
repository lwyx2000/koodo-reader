<script setup>
import { ref, computed, onMounted } from 'vue'
import Ebooks from './views/Ebooks.vue'
import PhysicalBooks from './views/PhysicalBooks.vue'
import Summary from './views/Summary.vue'
import ImportSheet from './components/ImportSheet.vue'
import BookDetail from './views/BookDetail.vue'
import Settings from './views/Settings.vue'
import { allBooks } from './db'
import { bootstrap, syncNow } from './sync'
import { checkUpdate, downloadAndInstall } from './updater'

const active = ref('ebook')
const books = ref([])
const showImport = ref(false)
const importMode = ref('menu')
const selected = ref(null)
const showSettings = ref(false)
const status = ref('')
const updateInfo = ref(null)
const updating = ref(false)
const updateMsg = ref('')

const tabs = [
  {
    key: 'ebook',
    label: '电子书',
    icon: [
      'M4 19.5A2.5 2.5 0 0 1 6.5 17H20',
      'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'
    ],
    comp: Ebooks
  },
  {
    key: 'physical',
    label: '实体书',
    icon: [
      'M21 8.5 12 3 3 8.5l9 5.5 9-5.5Z',
      'M3 8.5V17l9 5 9-5V8.5',
      'M12 14v8'
    ],
    comp: PhysicalBooks
  },
  {
    key: 'summary',
    label: '汇总',
    icon: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
    comp: Summary
  }
]

const activeBooks = computed(() => books.value.filter((b) => !b.deleted))
const currentTab = computed(() => tabs.find((t) => t.key === active.value) || tabs[0])
const tabCount = computed(() => {
  if (active.value === 'summary') return activeBooks.value.length
  return activeBooks.value.filter((b) => b.type === active.value).length
})
const sectionEyebrow = computed(() => (active.value === 'summary' ? '阅读数据' : '我的书架'))
const updateNotes = computed(() => {
  const notes = updateInfo.value && updateInfo.value.notes
  return Array.isArray(notes) ? notes.join('，') : notes || '点击更新'
})

async function reload() {
  books.value = await allBooks()
}

function openImport(mode = 'menu') {
  importMode.value = mode
  showImport.value = true
}

async function doSync() {
  status.value = '同步中…'
  try {
    await syncNow()
    await reload()
    status.value = '已同步'
  } catch (e) {
    status.value = '离线，已本地缓存'
  }
  setTimeout(() => (status.value = ''), 2500)
}

async function installUpdate() {
  if (!updateInfo.value || updating.value) return
  updating.value = true
  updateMsg.value = '正在下载安装包…'
  try {
    await downloadAndInstall(updateInfo.value)
    updateMsg.value = '安装包已准备好，请按系统提示完成安装'
    setTimeout(() => (updateMsg.value = ''), 5000)
  } catch (e) {
    updateMsg.value = '更新失败：' + e.message
  } finally {
    updating.value = false
  }
}

onMounted(async () => {
  await bootstrap()
  await reload()
  doSync()
  const info = await checkUpdate()
  if (info) updateInfo.value = info
})
</script>

<template>
  <div class="app">
    <header>
      <div class="brand">
        <div class="brand-mark">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
          </svg>
        </div>
        <div class="brand-text">
          <h1>书籍管理库</h1>
          <span class="brand-sub">{{ status || '个人藏书 · 阅读管理' }}</span>
        </div>
      </div>
      <div class="header-actions">
        <button class="icon-btn" @click="doSync" aria-label="同步" title="同步">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 11a8 8 0 0 0-14.9-4M4 4v5h5" />
            <path d="M4 13a8 8 0 0 0 14.9 4M20 20v-5h-5" />
          </svg>
        </button>
        <button class="icon-btn" @click="showSettings = true" aria-label="设置" title="设置">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 8.91a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 8.91 4.6 1.65 1.65 0 0 0 9.91 3.09V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 8.91c.2.36.52.65.91.8H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51.91Z" />
          </svg>
        </button>
      </div>
    </header>

    <div v-if="active !== 'summary'" class="action-bar">
      <button class="action-primary" @click="openImport('scan')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 8V5a2 2 0 0 1 2-2h3" />
          <path d="M16 3h3a2 2 0 0 1 2 2v3" />
          <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
          <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
          <path d="M8 9v6M11 9v6M14 9v6M16.5 9v6" />
        </svg>
        <span>扫码入库</span>
      </button>
      <button class="action-ghost" @click="openImport('file')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
        </svg>
        <span>导入文件</span>
      </button>
    </div>

    <div v-if="updateInfo" class="update-banner">
      <span>发现新版本 {{ updateInfo.version }}：{{ updateNotes }}</span>
      <button class="btn sm primary" :disabled="updating" @click="installUpdate">{{ updating ? '下载中…' : '更新' }}</button>
    </div>
    <div v-if="updateMsg" class="update-msg">{{ updateMsg }}</div>

    <main class="content">
      <div class="section-head">
        <div>
          <span class="eyebrow">{{ sectionEyebrow }}</span>
          <h2>{{ currentTab.label }}</h2>
        </div>
        <span class="count-pill">{{ tabCount }} 本</span>
      </div>
      <component :is="currentTab.comp" :books="activeBooks" @open="selected = $event" @import="openImport" />
    </main>


    <nav>
      <button v-for="tab in tabs" :key="tab.key" :class="{ active: active === tab.key }" @click="active = tab.key" :aria-label="tab.label" :title="tab.label">
        <span class="ico-wrap">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path v-for="(d, i) in tab.icon" :key="i" :d="d" />
          </svg>
        </span>
        <span>{{ tab.label }}</span>
      </button>
    </nav>

    <ImportSheet v-if="showImport" :mode="importMode" @close="showImport = false" @imported="reload(); showImport = false" />
    <BookDetail v-if="selected" :book="selected" @close="selected = null; reload()" />
    <Settings v-if="showSettings" @close="showSettings = false" />
  </div>
</template>
