<script setup>
import { computed } from 'vue'
import { api } from '../api'

const props = defineProps({
  book: { type: Object, required: true },
  /** 副信息：电子书为「作者 · 大小」，实体书为「作者 · 出版社」 */
  meta: { type: String, default: '' },
  /** 格式徽标：EPUB / PDF / MOBI… */
  format: { type: String, default: '' },
  /** 文件已缓存到本机，离线也能翻 */
  cached: { type: Boolean, default: false }
})
defineEmits(['open'])

const reading = computed(() => props.book.status === '在读')

const letter = computed(() => {
  const clean = String(props.book.title || '')
    .trim()
    .replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '')
  return clean ? clean.slice(0, 1).toUpperCase() : '书'
})

const pct = computed(() => {
  const n = Number(props.book.progress || 0)
  return n > 0 ? Math.min(100, n) : 0
})

const progressLabel = computed(() => {
  if (!pct.value) return ''
  if (pct.value >= 99.5) return '已读完'
  if (pct.value < 1) return '不到 1%'
  return Math.round(pct.value) + '%'
})

const tags = computed(() => (props.book.tags || []).slice(0, 2))
/** epub 徽标用绿色，其它格式保持中性灰 */
const isEpub = computed(() => String(props.format || '').toUpperCase().startsWith('EPUB'))
</script>

<template>
  <div class="book-tile" @click="$emit('open', book)">
    <div class="tile-cover" :class="{ 'is-reading': reading }">
      <img
        v-if="book.cover_url"
        class="tile-img"
        :src="api.coverUrl(book.cover_url)"
        alt=""
        loading="lazy"
      />
      <div v-else class="tile-ph"><span>{{ letter }}</span></div>
      <span v-if="reading" class="tile-flag">正在读</span>
      <slot name="action" />
    </div>

    <div class="tile-title" :title="book.title">{{ book.title }}</div>

    <div class="tile-meta">
      <span v-if="book.pendingUpload" class="tag">待上传</span>
      <span v-if="format" class="tag tag-fmt" :class="{ 'is-epub': isEpub }">{{ format }}</span>
      <span v-if="book.status" class="tag" :class="{ live: reading }">{{ book.status }}</span>
      <span v-if="cached" class="tag tag-cached">已下载</span>
      <span v-if="meta" class="tile-meta-text">{{ meta }}</span>
    </div>

    <div v-if="pct" class="progress">
      <div class="progress-bar"><i :style="{ width: pct + '%' }"></i></div>
      <span class="progress-text" :class="{ done: pct >= 99.5 }">{{ progressLabel }}</span>
    </div>
    <div v-else-if="tags.length" class="tile-meta">
      <span v-for="t in tags" :key="t" class="tag tag-plain">#{{ t }}</span>
    </div>
  </div>
</template>
