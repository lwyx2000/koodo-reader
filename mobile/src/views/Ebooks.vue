<script setup>
import { computed, ref, watch } from 'vue'
import { api } from '../api'
import { isCached } from '../reader/bookSource'
import { FORMAT_LABEL, detectFormat, isReadable } from '../reader/formats'
import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import BookTile from '../components/BookTile.vue'

const props = defineProps({
  books: { type: Array, default: () => [] },
  query: { type: String, default: '' },
  filtering: { type: Boolean, default: false }
})
const emit = defineEmits(['open', 'import', 'read'])
const list = computed(() => props.books.filter((b) => b.type === 'ebook'))

// 已缓存到本机（离线可读）的文件集合
const cached = ref({})
watch(
  list,
  async (items) => {
    const next = {}
    for (const b of items) {
      if (!b.filename) continue
      next[b.filename] = await isCached(b.filename)
    }
    cached.value = next
  },
  { immediate: true }
)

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

async function download(book) {
  if (!book.filename) return alert('这本书没有可下载的文件')
  const url = api.downloadUrl(book.filename)
  if (!Capacitor.isNativePlatform()) {
    const a = document.createElement('a')
    a.href = url
    a.download = book.filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    return
  }
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const blob = await res.blob()
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
    let saved
    try {
      saved = await Filesystem.writeFile({ path: book.filename, data: base64, directory: Directory.Downloads })
    } catch (e) {
      saved = await Filesystem.writeFile({ path: book.filename, data: base64, directory: Directory.Documents })
    }
    try { await Share.share({ title: book.title, files: [saved.uri] }) } catch (e) { /* 用户取消分享 */ }
  } catch (e) {
    alert('下载失败：' + e.message)
  }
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
        <button class="tile-action" aria-label="下载" title="下载" @click.stop="download(book)">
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
