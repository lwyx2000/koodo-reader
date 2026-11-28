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
const selected = ref(null)
const showSettings = ref(false)
const status = ref('')
const updateInfo = ref(null)
const updating = ref(false)
const updateMsg = ref('')

const tabs = [
  { key: 'ebook', label: '电子书', icon: '📚', comp: Ebooks },
  { key: 'physical', label: '实体书', icon: '📦', comp: PhysicalBooks },
  { key: 'summary', label: '汇总', icon: '📊', comp: Summary }
]

const activeBooks = computed(() => books.value.filter((b) => !b.deleted))
const updateNotes = computed(() => {
  const notes = updateInfo.value && updateInfo.value.notes
  return Array.isArray(notes) ? notes.join('，') : notes || '点击更新'
})

async function reload() {
  books.value = await allBooks()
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
      <h1>书籍管理库</h1>
      <div class="row">
        <span class="muted">{{ status }}</span>
        <button class="btn sm" @click="doSync">同步</button>
        <button class="btn sm" @click="showSettings = true">设置</button>
      </div>
    </header>

    <div v-if="updateInfo" class="update-banner">
      <span>发现新版本 {{ updateInfo.version }}：{{ updateNotes }}</span>
      <button class="btn sm primary" :disabled="updating" @click="installUpdate">{{ updating ? '下载中…' : '更新' }}</button>
    </div>
    <div v-if="updateMsg" class="update-msg">{{ updateMsg }}</div>

    <main class="content">
      <component :is="tabs.find((t) => t.key === active).comp" :books="activeBooks" @open="selected = $event" />
    </main>

    <button class="fab" @click="showImport = true" aria-label="导入图书">＋</button>

    <nav>
      <button v-for="tab in tabs" :key="tab.key" :class="{ active: active === tab.key }" @click="active = tab.key">
        <span class="ico">{{ tab.icon }}</span>
        <span>{{ tab.label }}</span>
      </button>
    </nav>

    <ImportSheet v-if="showImport" @close="showImport = false" @imported="reload(); showImport = false" />
    <BookDetail v-if="selected" :book="selected" @close="selected = null; reload()" />
    <Settings v-if="showSettings" @close="showSettings = false" />
  </div>
</template>
