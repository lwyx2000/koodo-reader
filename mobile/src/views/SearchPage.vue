<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import BookTile from '../components/BookTile.vue'
import { FORMAT_LABEL, detectFormat } from '../reader/formats'

/**
 * 全库搜索页：从「汇总 / 我的」这类非书架页点搜索进入。
 * 一次把电子书和实体书都查出来，按类型分组显示。
 */
const props = defineProps({
  books: { type: Array, default: () => [] }
})
const emit = defineEmits(['close', 'open'])

const query = ref('')
const input = ref(null)
const scope = ref('all')

onMounted(() => {
  nextTick(() => input.value && input.value.focus())
})

// 换关键词时回到「全部」，否则上一次选的分类会让结果看起来是空的
watch(query, () => {
  scope.value = 'all'
})

function clear() {
  query.value = ''
  nextTick(() => input.value && input.value.focus())
}

const q = computed(() => query.value.trim().toLowerCase())

const matched = computed(() => {
  if (!q.value) return []
  return props.books
    .filter((b) => {
      if (b.deleted) return false
      const fields = [b.title, b.author, b.publisher, b.isbn, b.filename, b.status, (b.tags || []).join(' ')]
      return fields.some((v) => String(v || '').toLowerCase().includes(q.value))
    })
    .slice()
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
})

const ebooks = computed(() => matched.value.filter((b) => b.type === 'ebook'))
const physicals = computed(() => matched.value.filter((b) => b.type === 'physical'))

const sections = computed(() => {
  const out = []
  if (scope.value !== 'physical' && ebooks.value.length) out.push({ key: 'ebook', label: '电子书', books: ebooks.value })
  if (scope.value !== 'ebook' && physicals.value.length) out.push({ key: 'physical', label: '实体书', books: physicals.value })
  return out
})

function fmtSize(bytes) {
  const n = Number(bytes || 0)
  if (!n) return '未知大小'
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB'
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  if (n >= 1024) return Math.round(n / 1024) + ' KB'
  return n + ' B'
}

function subtitle(book) {
  if (book.type === 'physical') {
    return `${book.author || '未知作者'} · ${book.publisher || '未知出版社'}`
  }
  return `${book.author || '未知作者'} · ${fmtSize(book.filesize)}`
}

function formatTag(book) {
  return book.type === 'ebook' ? FORMAT_LABEL[detectFormat(book.filename)] || '电子书' : ''
}
</script>

<template>
  <div class="search-page">
    <header class="sp-head">
      <button class="icon-btn" aria-label="返回" title="返回" @click="emit('close')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 18l-6-6 6-6" />
        </svg>
      </button>
      <div class="sp-input">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input ref="input" v-model="query" type="search" placeholder="搜索全部电子书与实体书" enterkeyhint="search" />
        <button v-if="query" class="sp-clear" aria-label="清空" @click="clear">×</button>
      </div>
    </header>

    <div class="sp-body">
      <template v-if="q">
        <div class="sp-summary">找到 <b>{{ matched.length }}</b> 本匹配图书<span v-if="matched.length"> · 电子 {{ ebooks.length }} · 实体 {{ physicals.length }}</span></div>

        <div class="sp-chips" v-if="matched.length">
          <button class="sp-chip" :class="{ on: scope === 'all' }" @click="scope = 'all'">全部 {{ matched.length }}</button>
          <button class="sp-chip" :class="{ on: scope === 'ebook' }" @click="scope = 'ebook'">电子书 {{ ebooks.length }}</button>
          <button class="sp-chip" :class="{ on: scope === 'physical' }" @click="scope = 'physical'">实体书 {{ physicals.length }}</button>
        </div>

        <template v-if="sections.length">
          <section v-for="s in sections" :key="s.key" class="sp-section">
            <h3>{{ s.label }} <span>{{ s.books.length }}</span></h3>
            <div class="book-grid">
              <BookTile
                v-for="book in s.books"
                :key="book.id"
                :book="book"
                :meta="subtitle(book)"
                :format="formatTag(book)"
                @open="emit('open', book)"
              />
            </div>
          </section>
        </template>
        <div v-else class="empty">
          <div class="empty-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </div>
          <h3>{{ matched.length ? '这一类没有匹配的书' : '没有找到匹配的书' }}</h3>
          <p v-if="matched.length">切回「全部」看看另一类，或换个关键词。</p>
          <p v-else>书名、作者、出版社、ISBN、标签和文件名都能搜，换个词试试。</p>
        </div>
      </template>

      <div v-else class="empty">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </div>
        <h3>搜索全部藏书</h3>
        <p>输入书名、作者、出版社、ISBN、标签或文件名，电子书和实体书一起查。</p>
      </div>
    </div>
  </div>
</template>
