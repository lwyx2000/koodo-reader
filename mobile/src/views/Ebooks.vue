<script setup>
import { computed } from 'vue'
import { api } from '../api'
import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

const props = defineProps({ books: { type: Array, default: () => [] } })
const emit = defineEmits(['open'])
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
  <div v-if="!list.length" class="muted">还没有电子书，点右下角 ＋ 导入。</div>
  <div v-for="book in list" :key="book.id" class="card" @click="emit('open', book)">
    <img v-if="book.cover_url" class="cover" :src="api.coverUrl(book.cover_url)" alt="" />
    <div v-else class="cover-ph">EPUB</div>
    <div class="card-main">
      <div class="title">{{ book.title }}</div>
      <div class="meta">{{ book.author || '未知作者' }} · {{ (book.filesize / 1048576).toFixed(1) }} MB</div>
      <div class="meta">
        <span v-if="book.pendingUpload" class="tag">待上传</span>
        <span v-if="book.status" class="tag">{{ book.status }}</span>
      </div>
    </div>
    <button class="btn sm" @click.stop="download(book)">下载</button>
  </div>
</template>
