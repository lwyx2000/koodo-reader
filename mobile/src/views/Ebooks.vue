<script setup>
import { computed } from 'vue'
import { api } from '../api'
import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

const props = defineProps({
  books: { type: Array, default: () => [] },
  query: { type: String, default: '' }
})
const emit = defineEmits(['open', 'import'])
const list = computed(() => props.books.filter((b) => b.type === 'ebook'))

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
    <h3>{{ query ? '没有匹配的电子书' : '还没有电子书' }}</h3>
    <p v-if="query">换个关键词试试，或清空上方搜索框。</p>
    <p v-else>导入 EPUB、PDF、MOBI 等文件，离线时会先缓存在本机，回到局域网再同步。</p>
    <button v-if="!query" class="btn primary empty-cta" @click="emit('import', 'file')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width: 17px; height: 17px">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
      </svg>
      导入电子书
    </button>
  </div>

  <div v-for="book in list" :key="book.id" class="card book-card" @click="emit('open', book)">
    <div class="cover-wrap">
      <img v-if="book.cover_url" class="cover" :src="api.coverUrl(book.cover_url)" alt="" />
      <div v-else class="cover-ph">EPUB</div>
    </div>
    <div class="card-main">
      <div class="title">{{ book.title }}</div>
      <div class="meta">{{ book.author || '未知作者' }} · {{ (book.filesize / 1048576).toFixed(1) }} MB</div>
      <div class="meta">
        <span v-if="book.pendingUpload" class="tag">待上传</span>
        <span v-if="book.status" class="tag">{{ book.status }}</span>
      </div>
    </div>
    <button class="icon-btn card-action" @click.stop="download(book)" aria-label="下载" title="下载">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 3v12" />
        <path d="M7 10l5 5 5-5" />
        <path d="M5 21h14" />
      </svg>
    </button>
  </div>
</template>
