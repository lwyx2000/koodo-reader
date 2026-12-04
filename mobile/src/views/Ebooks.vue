<script setup>
import { computed, ref, watch } from 'vue'
import { cacheBook, isCached, removeCache } from '../reader/bookSource'
import { cacheCover } from '../reader/coverSource'
import { FORMAT_LABEL, detectFormat, isReadable } from '../reader/formats'
import BookTile from '../components/BookTile.vue'
import { showToast } from '../ui/toast'
import { haptic } from '../haptics'

const props = defineProps({
  books: { type: Array, default: () => [] },
  query: { type: String, default: '' },
  filtering: { type: Boolean, default: false }
})
const emit = defineEmits(['open', 'import', 'read'])
const list = computed(() => props.books.filter((b) => b.type === 'ebook'))

// 已下载到本机（离线可读）的文件集合
const cached = ref({})
async function refreshCached() {
  const next = {}
  for (const b of list.value) {
    if (!b.filename) continue
    next[b.filename] = await isCached(b.filename)
  }
  cached.value = next
}
watch(list, refreshCached, { immediate: true })

function fmtSize(bytes) {
  const n = Number(bytes || 0)
  if (!n) return '未知大小'
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB'
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  if (n >= 1024) return Math.round(n / 1024) + ' KB'
  return n + ' B'
}

function subtitle(book) {
  return `${book.author || '未知作者'} · ${fmtSize(book.filesize)}`
}

function formatTag(filename) {
  return FORMAT_LABEL[detectFormat(filename)] || '电子书'
}

/** 能读就直接进阅读器，不支持的格式回详情页 */
function openBook(book) {
  if (book.filename && isReadable(book.filename)) emit('read', book)
  else emit('open', book)
}

/** 下载 = 存进 App 内的离线缓存，断网也能读 */
async function download(book) {
  if (!book.filename) return showToast('这本书没有可下载的文件')
  if (cached.value[book.filename]) return showToast('已经下载到本机了')
  showToast('正在下载…', 10000)
  try {
    await cacheBook(book.filename)
    // 顺带把封面也缓存下来，离线书架/详情不再裂图（失败不影响书本体下载）
    if (book.cover_url) cacheCover(book.cover_url).catch(() => {})
    cached.value = { ...cached.value, [book.filename]: true }
    haptic(10)
    showToast(`已下载《${book.title}》，断网也能看`)
  } catch (e) {
    showToast('下载失败：' + e.message)
  }
}

/** 只删手机里的副本，服务器上的书和进度都不动 */
async function removeLocal(book) {
  if (!cached.value[book.filename]) return
  const ok = window.confirm(
    `删除本机上的《${book.title}》？\n服务器上的文件不会删，下次打开会重新下载。`
  )
  if (!ok) return
  await removeCache(book.filename)
  cached.value = { ...cached.value, [book.filename]: false }
  haptic(8)
  showToast('已删除本机文件')
}
</script>

<template>
  <div v-if="!list.length" class="empty">
    <div class="empty-icon">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      </svg>
    </div>
    <h3>{{ filtering ? '没有匹配的电子书' : '还没有电子书' }}</h3>
    <p v-if="filtering">换个关键词，或清空上方筛选试试。</p>
    <p v-else>导入 EPUB、PDF、MOBI 等文件，离线时会先缓存在本机，回到局域网再同步。</p>
    <button v-if="!filtering" class="btn primary empty-cta" @click="emit('import', 'file')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width: 17px; height: 17px">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
      </svg>
      导入电子书
    </button>
  </div>

  <div v-else class="book-grid">
    <BookTile
      v-for="book in list"
      :key="book.id"
      :book="book"
      :meta="subtitle(book)"
      :format="formatTag(book.filename)"
      :cached="!!cached[book.filename]"
      @open="openBook(book)"
    >
      <template #action>
        <button
          v-if="cached[book.filename]"
          class="tile-action is-cached"
          aria-label="删除本机文件"
          title="删除本机文件"
          @click.stop="removeLocal(book)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 7h16" />
            <path d="M9 7V5h6v2" />
            <path d="M6 7l1 13h10l1-13" />
            <path d="M10 11v5M14 11v5" />
          </svg>
        </button>
        <button v-else class="tile-action" aria-label="下载到本机" title="下载到本机" @click.stop="download(book)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3v12" />
            <path d="M7 10l5 5 5-5" />
            <path d="M5 21h14" />
          </svg>
        </button>
      </template>
    </BookTile>
  </div>
</template>
