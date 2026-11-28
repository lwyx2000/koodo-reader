<script setup>
import { computed } from 'vue'
import { api } from '../api'

const props = defineProps({ books: { type: Array, default: () => [] } })
const emit = defineEmits(['open'])
const list = computed(() => props.books.filter((b) => b.type === 'physical'))
</script>

<template>
  <div v-if="!list.length" class="muted">还没有实体书，点右下角 ＋ 扫码添加。</div>
  <div v-for="book in list" :key="book.id" class="card" @click="emit('open', book)">
    <img v-if="book.cover_url" class="cover" :src="api.coverUrl(book.cover_url)" alt="" />
    <div v-else class="cover-ph">ISBN</div>
    <div class="card-main">
      <div class="title">{{ book.title }}</div>
      <div class="meta">{{ book.author || '未知作者' }} · {{ book.publisher || '未知出版社' }}</div>
      <div class="meta">
        ISBN {{ book.isbn || '—' }}
        <span v-if="book.status" class="tag">{{ book.status }}</span>
      </div>
    </div>
  </div>
</template>
