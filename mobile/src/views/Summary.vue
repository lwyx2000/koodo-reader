<script setup>
import { computed } from 'vue'
import { effectiveStatus } from '../bookState'
import { api } from '../api'

const props = defineProps({
  books: { type: Array, default: () => [] },
  serverTotal: { type: Number, default: null },
  online: { type: Boolean, default: false }
})
const emit = defineEmits(['open', 'filter'])

function formatSize(bytes) {
  const n = Number(bytes || 0)
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + 'GB'
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + 'MB'
  return Math.max(1, Math.round(n / 1024)) + 'KB'
}

const liveBooks = computed(() => props.books.filter((b) => !b.deleted))

const localStats = computed(() => {
  const now = new Date()
  const cutoff30 = new Date(now.getTime() - 30 * 86400000).toISOString()
  const monthKey = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0')
  const byStatus = {}
  const byMonth = {}
  let ebook = 0
  let physical = 0
  let ebookBytes = 0
  let recent30 = 0
  let thisMonth = 0
  let done = 0
  let reading = 0

  for (const b of liveBooks.value) {
    if (b.type === 'ebook') ebook++
    if (b.type === 'physical') physical++
    // 有进度但没手动标记的书也算「在读」，统计口径和书架保持一致
    const status = effectiveStatus(b) || '未标记'
    byStatus[status] = (byStatus[status] || 0) + 1
    if (status === '已读') done++
    else if (status === '在读') reading++
    const created = b.created_at || ''
    if (created >= cutoff30) recent30++
    if (created.length >= 7) {
      const key = created.slice(0, 7)
      byMonth[key] = (byMonth[key] || 0) + 1
      if (key === monthKey) thisMonth++
    }
    if (b.type === 'ebook') ebookBytes += Number(b.filesize || 0)
  }

  const monthly = []
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    monthly.push({ month: key, count: byMonth[key] || 0, current: key === monthKey })
  }

  const total = liveBooks.value.length
  return {
    total,
    ebook,
    physical,
    reading,
    done,
    unread: Math.max(0, total - done - reading),
    recent30,
    thisMonth,
    ebookBytes,
    byStatus,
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

const pctOf = (n) => (stats.value.total ? Math.round((n / stats.value.total) * 100) : 0)

/** 系列：套数与覆盖册数，折叠文件夹后一眼能看到规模 */
const seriesStats = computed(() => {
  const map = new Map()
  for (const b of liveBooks.value) {
    const name = String(b.series || '').trim()
    if (!name) continue
    map.set(name, (map.get(name) || 0) + 1)
  }
  let books = 0
  for (const n of map.values()) books += n
  return { count: map.size, books }
})

/** 书库体检：只统计电子书，和电子书页的筛选结果口径一致 */
const checks = computed(() => {
  const out = { cover: 0, isbn: 0, file: 0, author: 0 }
  for (const b of liveBooks.value) {
    if (b.type !== 'ebook') continue
    if (!b.cover_url) out.cover++
    if (!String(b.isbn || '').trim()) out.isbn++
    if (!String(b.filename || '').trim()) out.file++
    if (!String(b.author || '').trim()) out.author++
  }
  return out
})

const checkList = computed(() => [
  { key: 'cover', label: '缺封面', count: checks.value.cover },
  { key: 'isbn', label: '缺 ISBN', count: checks.value.isbn },
  { key: 'file', label: '缺文件', count: checks.value.file },
  { key: 'author', label: '缺作者', count: checks.value.author }
])
const checksTotal = computed(() => checkList.value.reduce((n, c) => n + c.count, 0))

/** 横向条：按数量倒序，条长相对最大值；type 决定点进去跳到哪个书架页 */
function rank(list, limit) {
  const sorted = [...list].sort((a, b) => b.count - a.count).slice(0, limit)
  const max = Math.max(1, ...sorted.map((r) => r.count))
  return sorted.map((r) => ({
    ...r,
    pct: Math.round((r.count / max) * 100),
    type: r.ebook > 0 && r.ebook * 2 >= r.count ? 'ebook' : 'physical'
  }))
}

function extOf(filename) {
  const m = String(filename || '').match(/\.([A-Za-z0-9]+)$/)
  return m ? m[1].toLowerCase() : ''
}

/** 电子书格式：epub / pdf / txt … */
const formatRows = computed(() => {
  const map = new Map()
  for (const b of liveBooks.value) {
    if (b.type !== 'ebook') continue
    const ext = extOf(b.filename)
    if (!ext) continue
    const cur = map.get(ext) || { name: ext, count: 0, ebook: 0 }
    cur.count++
    cur.ebook++
    map.set(ext, cur)
  }
  return rank([...map.values()], 6)
})

function groupRows(pick) {
  const map = new Map()
  for (const b of liveBooks.value) {
    const name = pick(b)
    if (!name) continue
    const cur = map.get(name) || { name, count: 0, ebook: 0 }
    cur.count++
    if (b.type === 'ebook') cur.ebook++
    map.set(name, cur)
  }
  return [...map.values()]
}

const authorRows = computed(() =>
  rank(groupRows((b) => String(b.author || '').trim()), 5)
)

const publisherRows = computed(() =>
  rank(groupRows((b) => String(b.publisher || '').trim()), 5)
)

/** 出版年代：按十年归并，没有年份的不参与 */
const decadeRows = computed(() =>
  rank(
    groupRows((b) => {
      const y = Number(b.year)
      if (!y || y < 1900 || y > 2100) return ''
      return Math.floor(y / 10) * 10 + 's'
    }),
    6
  )
)

const tagRows = computed(() => {
  const map = new Map()
  for (const b of liveBooks.value) {
    for (const tag of b.tags || []) {
      const t = String(tag).trim()
      if (!t) continue
      const cur = map.get(t) || { name: t, count: 0, ebook: 0 }
      cur.count++
      if (b.type === 'ebook') cur.ebook++
      map.set(t, cur)
    }
  }
  return rank([...map.values()], 12)
})

/** 继续阅读：有进度、还没读完的书，最近读过的排前面 */
const continuing = computed(() =>
  liveBooks.value
    .filter((b) => effectiveStatus(b) === '在读' && Number(b.progress || 0) > 0)
    .sort((a, b) =>
      String(b.progress_at || b.updated_at || '').localeCompare(String(a.progress_at || a.updated_at || ''))
    )
    .slice(0, 4)
)

const recent = computed(() =>
  [...liveBooks.value]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 5)
)

const maxMonth = computed(() => Math.max(1, ...(stats.value.monthly || []).map((m) => m.count || 0)))

function shortDate(iso) {
  const s = String(iso || '')
  return s.length >= 10 ? s.slice(5, 10) : ''
}

function goFilter(payload) {
  emit('filter', payload)
}

function checkBook(payload) {
  if (!payload.count) return
  goFilter({ type: 'ebook', need: payload.key })
}
</script>

<template>
  <div class="sum">
    <section class="sum-hero">
      <div class="sum-hero-top">
        <div class="sum-hero-lead">
          <span class="eyebrow">藏书总览</span>
          <div class="summary-total">{{ stats.total }}<small>本</small></div>
          <p class="sum-hero-sub">
            近 30 天新增 {{ stats.recent30 }} 本 · 本月 {{ stats.thisMonth }} 本
          </p>
        </div>
        <span class="count-pill">{{ source }}</span>
      </div>

      <div class="sum-kpi">
        <div class="sum-kpi-cell">
          <span>电子书</span>
          <b>{{ stats.ebook }}</b>
        </div>
        <div class="sum-kpi-cell">
          <span>实体书</span>
          <b>{{ stats.physical }}</b>
        </div>
        <div class="sum-kpi-cell">
          <span>系列</span>
          <b>{{ seriesStats.count }}<em v-if="seriesStats.count">套</em></b>
        </div>
        <div class="sum-kpi-cell">
          <span>体积</span>
          <b class="is-text">{{ formatSize(stats.ebookBytes) }}</b>
        </div>
      </div>

      <template v-if="stats.total">
        <div class="sum-stack" aria-hidden="true">
          <i class="done" :style="{ width: pctOf(stats.done) + '%' }"></i>
          <i class="reading" :style="{ width: pctOf(stats.reading) + '%' }"></i>
        </div>
        <p class="sum-legend">
          <button class="sum-legend-item" @click="goFilter({ status: '已读' })">
            <i class="dot done"></i>已读 {{ stats.done }}
          </button>
          <button class="sum-legend-item" @click="goFilter({ status: '在读' })">
            <i class="dot reading"></i>在读 {{ stats.reading }}
          </button>
          <button class="sum-legend-item" @click="goFilter({ status: '未标记' })">
            <i class="dot"></i>未读 {{ stats.unread }}
          </button>
          <span class="sum-rate">读完 {{ pctOf(stats.done) }}%</span>
        </p>
      </template>
    </section>

    <p v-if="cloudDiff > 0" class="muted sum-note">云端还有 {{ cloudDiff }} 本未同步到本机，下拉刷新即可拉取。</p>
    <p v-else-if="cloudDiff < 0" class="muted sum-note">本机有 {{ -cloudDiff }} 本尚未上传到云端。</p>

    <template v-if="continuing.length">
      <h3>继续阅读</h3>
      <button v-for="book in continuing" :key="book.id" class="sum-continue" @click="emit('open', book)">
        <span class="sum-continue-cover">
          <img
            v-if="book.cover_url"
            :src="api.coverUrl(book.cover_url)"
            alt=""
            @error="$event.target.style.display = 'none'"
          />
          <span v-else>{{ (book.title || '书').slice(0, 1) }}</span>
        </span>
        <span class="sum-continue-main">
          <span class="sum-continue-title">{{ book.title }}</span>
          <span class="muted">{{ book.author || '未知作者' }}</span>
          <span class="sum-continue-bar">
            <i><b :style="{ width: Math.min(100, Number(book.progress || 0)) + '%' }"></b></i>
            <em>{{ Math.max(1, Math.round(Number(book.progress || 0))) }}%</em>
          </span>
        </span>
        <span class="sum-continue-go">继续读</span>
      </button>
    </template>

    <h3>书库体检</h3>
    <div class="sum-check">
      <button
        v-for="c in checkList"
        :key="c.key"
        class="sum-check-cell"
        :class="{ ok: !c.count }"
        @click="checkBook(c)"
      >
        <span>{{ c.label }}</span>
        <b>{{ c.count || '✓' }}</b>
      </button>
    </div>
    <p class="muted sum-note">
      {{ checksTotal ? `${checksTotal} 处待补，点一项直接筛出这些书` : '都很齐全，没什么要补的' }}
    </p>

    <h3>最近添加</h3>
    <div v-if="!recent.length" class="muted">暂无藏书</div>
    <button v-for="book in recent" :key="book.id" class="sum-recent" @click="emit('open', book)">
      <span class="sum-recent-cover">
        <img
          v-if="book.cover_url"
          :src="api.coverUrl(book.cover_url)"
          alt=""
          @error="$event.target.style.display = 'none'"
        />
        <span v-else>{{ (book.title || '书').slice(0, 1) }}</span>
      </span>
      <span class="sum-recent-main">
        <span class="sum-recent-title">{{ book.title }}</span>
        <span class="muted">{{ book.type === 'ebook' ? '电子书' : '实体书' }} · {{ book.author || '未知作者' }}</span>
      </span>
      <span class="muted sum-recent-date">{{ shortDate(book.created_at) }}</span>
    </button>

    <h3>近 6 个月新增</h3>
    <div class="sum-cols">
      <div v-for="m in stats.monthly" :key="m.month" class="sum-col" :class="{ now: m.current }">
        <b>{{ m.count }}</b>
        <span class="sum-col-track"><i :style="{ height: Math.round((m.count / maxMonth) * 100) + '%' }"></i></span>
        <span class="sum-col-label">{{ m.month.slice(5) }} 月</span>
      </div>
    </div>

    <template v-if="formatRows.length">
      <h3>电子书格式</h3>
      <button
        v-for="r in formatRows"
        :key="r.name"
        class="sum-row"
        @click="goFilter({ type: 'ebook', query: '.' + r.name })"
      >
        <span class="sum-row-name">{{ r.name.toUpperCase() }}</span>
        <span class="bar"><i :style="{ width: r.pct + '%' }"></i></span>
        <b>{{ r.count }}</b>
      </button>
    </template>

    <template v-if="authorRows.length">
      <h3>作者</h3>
      <button
        v-for="r in authorRows"
        :key="r.name"
        class="sum-row"
        @click="goFilter({ type: r.type, query: r.name })"
      >
        <span class="sum-row-name">{{ r.name }}</span>
        <span class="bar"><i :style="{ width: r.pct + '%' }"></i></span>
        <b>{{ r.count }}</b>
      </button>
    </template>

    <template v-if="publisherRows.length">
      <h3>出版社</h3>
      <button
        v-for="r in publisherRows"
        :key="r.name"
        class="sum-row"
        @click="goFilter({ type: r.type, query: r.name })"
      >
        <span class="sum-row-name">{{ r.name }}</span>
        <span class="bar"><i :style="{ width: r.pct + '%' }"></i></span>
        <b>{{ r.count }}</b>
      </button>
    </template>

    <template v-if="decadeRows.length">
      <h3>出版年代</h3>
      <button
        v-for="r in decadeRows"
        :key="r.name"
        class="sum-row"
        @click="goFilter({ type: r.type, query: r.name.replace(/s$/, '') })"
      >
        <span class="sum-row-name">{{ r.name }}</span>
        <span class="bar"><i :style="{ width: r.pct + '%' }"></i></span>
        <b>{{ r.count }}</b>
      </button>
    </template>

    <template v-if="tagRows.length">
      <h3>标签</h3>
      <div class="sum-tags">
        <button
          v-for="r in tagRows"
          :key="r.name"
          class="tag sum-tag"
          @click="goFilter({ type: r.type, tag: r.name })"
        >
          {{ r.name }} · {{ r.count }}
        </button>
      </div>
    </template>
  </div>
</template>
