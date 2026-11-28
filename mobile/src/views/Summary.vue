<script setup>
import { computed } from 'vue'

const props = defineProps({
  books: { type: Array, default: () => [] },
  serverTotal: { type: Number, default: null },
  online: { type: Boolean, default: false }
})
const emit = defineEmits(['open'])

function formatSize(bytes) {
  const n = Number(bytes || 0)
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  return Math.max(1, Math.round(n / 1024)) + ' KB'
}

const liveBooks = computed(() => props.books.filter((b) => !b.deleted))

const localStats = computed(() => {
  const now = new Date()
  const cutoff30 = new Date(now.getTime() - 30 * 86400000).toISOString()
  const byStatus = {}
  const byTag = {}
  const byMonth = {}
  let ebook = 0
  let physical = 0
  let ebookBytes = 0
  let recent30 = 0
  let inProgress = 0
  let finished = 0

  for (const b of liveBooks.value) {
    if (b.type === 'ebook') ebook++
    if (b.type === 'physical') physical++
    const pct = Number(b.progress || 0)
    if (pct > 0) {
      if (pct >= 99.5) finished++
      else inProgress++
    }
    const status = b.status || '未标记'
    byStatus[status] = (byStatus[status] || 0) + 1
    for (const tag of b.tags || []) {
      const t = String(tag).trim()
      if (t) byTag[t] = (byTag[t] || 0) + 1
    }
    const created = b.created_at || ''
    if (created >= cutoff30) recent30++
    if (created.length >= 7) byMonth[created.slice(0, 7)] = (byMonth[created.slice(0, 7)] || 0) + 1
    if (b.type === 'ebook') ebookBytes += Number(b.filesize || 0)
  }

  const monthly = []
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    monthly.push({ month: key, count: byMonth[key] || 0 })
  }

  return {
    total: liveBooks.value.length,
    ebook,
    physical,
    reading: byStatus['在读'] || 0,
    inProgress,
    finished,
    recent30,
    ebookBytes,
    byStatus,
    byTag,
    monthly
  }
})

// 统计始终以本机缓存为准：本机是完整副本，实体书即使还没上传也能正确计数。
// 云端总数只用于对比提示，避免出现「云端有、本机没同步」时数字自相矛盾。
const stats = computed(() => localStats.value)
const cloudDiff = computed(() => {
  if (props.serverTotal === null) return 0
  return props.serverTotal - localStats.value.total
})
const source = computed(() => {
  if (!props.online) return '本机 · 离线'
  if (props.serverTotal === null) return '本机'
  return cloudDiff.value === 0 ? '本机 · 云端一致' : '本机 · 待同步'
})
const recent = computed(() => liveBooks.value.slice(0, 5))
const statusRows = computed(() => Object.entries(stats.value.byStatus || {}).sort((a, b) => b[1] - a[1]).slice(0, 10))
const tagRows = computed(() => Object.entries(stats.value.byTag || {}).sort((a, b) => b[1] - a[1]).slice(0, 12))
const maxMonth = computed(() => Math.max(1, ...(stats.value.monthly || []).map((m) => m.count || 0)))
</script>

<template>
  <div>
    <div class="summary-hero">
      <div>
        <span class="eyebrow">藏书总览</span>
        <div class="summary-total">{{ stats.total }}<small>本</small></div>
      </div>
      <span class="count-pill">{{ source }}</span>
    </div>
    <p v-if="cloudDiff > 0" class="muted" style="margin: -6px 2px 12px">云端还有 {{ cloudDiff }} 本未同步到本机，下拉刷新即可拉取。</p>
    <p v-else-if="cloudDiff < 0" class="muted" style="margin: -6px 2px 12px">本机有 {{ -cloudDiff }} 本尚未上传到云端。</p>

    <div class="stat-grid">
      <div class="stat"><span class="muted">全部藏书</span><b>{{ stats.total }}</b></div>
      <div class="stat"><span class="muted">电子书</span><b>{{ stats.ebook }}</b></div>
      <div class="stat"><span class="muted">实体书</span><b>{{ stats.physical }}</b></div>
      <div class="stat"><span class="muted">在读</span><b>{{ stats.reading }}</b></div>
      <div class="stat"><span class="muted">正在读（有进度）</span><b>{{ stats.inProgress }}</b></div>
      <div class="stat"><span class="muted">已读完</span><b>{{ stats.finished }}</b></div>
      <div class="stat"><span class="muted">近 30 天新增</span><b>{{ stats.recent30 }}</b></div>
      <div class="stat"><span class="muted">电子书容量</span><b style="font-size: 18px">{{ formatSize(stats.ebookBytes) }}</b></div>
    </div>

    <h3>最近添加</h3>
    <div v-if="!recent.length" class="muted">暂无藏书</div>
    <div v-for="book in recent" :key="book.id" class="card" @click="emit('open', book)">
      <div class="card-main">
        <div class="title">{{ book.title }}</div>
        <div class="meta">{{ book.type === 'ebook' ? '电子书' : '实体书' }} · {{ book.author || '未知作者' }}</div>
        <div v-if="book.progress" class="progress">
          <div class="progress-bar"><i :style="{ width: Math.min(100, Number(book.progress)) + '%' }"></i></div>
          <span class="progress-text">{{ Number(book.progress) >= 99.5 ? '已读完' : Number(book.progress) < 1 ? '不到 1%' : Math.round(book.progress) + '%' }}</span>
        </div>
      </div>
    </div>

    <h3>阅读状态</h3>
    <div v-if="!statusRows.length" class="muted">暂无数据</div>
    <div v-for="[name, count] in statusRows" :key="name" class="card">
      <div class="card-main"><b>{{ name }}</b></div>
      <b>{{ count }}</b>
    </div>

    <h3>标签分布</h3>
    <div v-if="!tagRows.length" class="muted">暂无标签</div>
    <div v-else>
      <span v-for="[name, count] in tagRows" :key="name" class="tag" style="margin-right: 6px">{{ name }} · {{ count }}</span>
    </div>

    <h3>近 6 个月新增</h3>
    <div v-for="m in stats.monthly || []" :key="m.month" class="bar-row">
      <span>{{ m.month }}</span>
      <div class="bar"><i :style="{ width: Math.round((m.count / maxMonth) * 100) + '%' }"></i></div>
      <b>{{ m.count }}</b>
    </div>
  </div>
</template>
