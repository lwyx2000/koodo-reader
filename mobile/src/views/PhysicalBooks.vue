<script setup>
import { computed } from 'vue'
import BookTile from '../components/BookTile.vue'

const props = defineProps({
  books: { type: Array, default: () => [] },
  query: { type: String, default: '' },
  filtering: { type: Boolean, default: false }
})
const emit = defineEmits(['open', 'import'])
const list = computed(() => props.books.filter((b) => b.type === 'physical'))

function subtitle(book) {
  return [book.author, book.publisher].filter(Boolean).join(' · ') || `ISBN ${book.isbn || '—'}`
}
</script>

<template>
  <div v-if="!list.length" class="empty">
    <div class="empty-icon">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 8.5 12 3 3 8.5l9 5.5 9-5.5Z" />
        <path d="M3 8.5V17l9 5 9-5V8.5" />
        <path d="M12 14v8" />
      </svg>
    </div>
    <h3>{{ filtering ? '没有匹配的实体书' : '还没有实体书' }}</h3>
    <p v-if="filtering">换个关键词，或清空上方筛选试试。</p>
    <p v-else>扫描书背面的 ISBN 条码，自动查询书名、作者和封面，几秒就能入库。</p>
    <button v-if="!filtering" class="btn primary empty-cta" @click="emit('import', 'scan')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width: 17px; height: 17px">
        <path d="M3 8V5a2 2 0 0 1 2-2h3" />
        <path d="M16 3h3a2 2 0 0 1 2 2v3" />
        <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
        <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
        <path d="M8 9v6M11 9v6M14 9v6M16.5 9v6" />
      </svg>
      扫码添加
    </button>
  </div>

  <div v-else class="book-grid">
    <BookTile
      v-for="book in list"
      :key="book.id"
      :book="book"
      :meta="subtitle(book)"
      @open="emit('open', book)"
    />
  </div>
</template>
