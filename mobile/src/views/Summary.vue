<script setup>
import { computed } from 'vue'

const props = defineProps({ books: { type: Array, default: () => [] } })
const emit = defineEmits(['open'])

const ebookCount = computed(() => props.books.filter((b) => b.type === 'ebook').length)
const physicalCount = computed(() => props.books.filter((b) => b.type === 'physical').length)
const reading = computed(() => props.books.filter((b) => b.status === '在读').length)
const recent = computed(() => props.books.slice(0, 5))
const byStatus = computed(() => {
  const out = {}
  for (const b of props.books) out[b.status || '未标记'] = (out[b.status || '未标记'] || 0) + 1
  return out
})
</script>

<template>
  <div class="stat-grid">
    <div class="stat"><span class="muted">全部藏书</span><b>{{ books.length }}</b></div>
    <div class="stat"><span class="muted">电子书</span><b>{{ ebookCount }}</b></div>
    <div class="stat"><span class="muted">实体书</span><b>{{ physicalCount }}</b></div>
    <div class="stat"><span class="muted">在读</span><b>{{ reading }}</b></div>
  </div>

  <h3>最近添加</h3>
  <div v-if="!recent.length" class="muted">暂无藏书</div>
  <div v-for="book in recent" :key="book.id" class="card" @click="emit('open', book)">
    <div class="card-main">
      <div class="title">{{ book.title }}</div>
      <div class="meta">{{ book.type === 'ebook' ? '电子书' : '实体书' }} · {{ book.author || '未知作者' }}</div>
    </div>
  </div>

  <h3>阅读状态</h3>
  <div class="card" v-for="(count, name) in byStatus" :key="name">
    <div class="card-main"><b>{{ name }}</b></div>
    <b>{{ count }}</b>
  </div>
</template>
