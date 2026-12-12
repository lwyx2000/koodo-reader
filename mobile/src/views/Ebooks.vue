<script setup>
import { computed, ref, watch } from 'vue'
import { api } from '../api'
import { cacheBook, isCached, removeCache } from '../reader/bookSource'
import { cacheCover } from '../reader/coverSource'
import { FORMAT_LABEL, detectFormat, isReadable } from '../reader/formats'
import BookTile from '../components/BookTile.vue'
import SeriesFolder from '../components/SeriesFolder.vue'
import SeriesSheet from '../components/SeriesSheet.vue'
import ManageSheet from '../components/ManageSheet.vue'
import { buildSeries, detectSeries, missingVolumes } from '../series'
import { purgeLocal } from '../db'
import { showToast } from '../ui/toast'
import { askConfirm } from '../ui/confirm'
import { haptic } from '../haptics'
import { purgeBooksPermanently } from '../purge'

const props = defineProps({
  books: { type: Array, default: () => [] },
  /** 服务端已删除、本机还留着的电子书（用来提示"书库已删，仅本地"） */
  deletedBooks: { type: Array, default: () => [] },
  query: { type: String, default: '' },
  filtering: { type: Boolean, default: false }
})
const emit = defineEmits(['open', 'import', 'read', 'changed'])
// 服务器已删的书不进正常列表，也就不会出现在系列分组里——避免同名新旧两本同时显示。
const removedIds = computed(() => new Set(props.deletedBooks.map((b) => String(b.id))))
const list = computed(() =>
  props.books.filter((b) => b.type === 'ebook' && !removedIds.value.has(String(b.id)))
)

// 已下载到本机（离线可读）的文件集合
const cached = ref({})
async function refreshCached() {
  const next = {}
  for (const b of [...list.value, ...props.deletedBooks]) {
    if (!b.filename) continue
    next[b.filename] = await isCached(b.filename)
  }
  cached.value = next
}
watch([list, () => props.deletedBooks], refreshCached, { immediate: true })

// 服务器书单里已经没有、但本机还留着记录的书：置顶显示「远程已删」角标。
// 以服务器对比为准，不依赖本地缓存是否还在（清过缓存也要能看到）。
const visibleIds = computed(() => new Set(list.value.map((b) => b.id)))
const orphans = computed(() =>
  props.deletedBooks.filter((b) => b.filename && !visibleIds.value.has(b.id))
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

/** 下载 = 存进 App 内的离线缓存，断网也能读 */
async function download(book) {
  if (!book.filename) return showToast('这本书没有可下载的文件')
  if (cached.value[book.filename]) return showToast('已经下载到本机了')
  showToast('正在下载…', 10000)
  try {
    await cacheBook(book.filename)
    // 顺带把封面也缓存下来，离线书架/详情不再裂图（失败不影响书本体下载）
    if (book.cover_url) cacheCover(book.cover_url).catch(() => {})
    cached.value = { ...cached.value, [book.filename]: true }
    haptic(10)
    showToast(`已下载《${book.title}》，断网也能看`)
  } catch (e) {
    showToast('下载失败：' + e.message)
  }
}

/** 只删手机里的副本，服务器上的书和进度都不动 */
async function removeLocal(book) {
  if (!cached.value[book.filename]) return
  const ok = await askConfirm({
    title: '删除本机文件',
    message: `删除本机上的《${book.title}》？\n服务器上的文件不会删，下次打开会重新下载。`,
    okText: '删除',
    danger: true
  })
  if (!ok) return
  await removeCache(book.filename)
  cached.value = { ...cached.value, [book.filename]: false }
  haptic(8)
  showToast('已删除本机文件')
}

/** 远程已删的书长按：从本机彻底移除（缓存文件 + 本地记录），不动服务器 */
async function onRemovedLongPress(book) {
  const ok = await askConfirm({
    title: '从本机移除',
    message: `《${book.title}》在服务器上已被删除。\n要从本机彻底移除这本书（含下载副本）吗？`,
    okText: '移除',
    danger: true
  })
  if (!ok) return
  try {
    if (book.filename) await removeCache(book.filename)
  } catch (e) {
    /* 缓存可能已不存在，忽略 */
  }
  await purgeLocal(book.id)
  haptic(10)
  showToast('已从本机移除')
  emit('changed')
}

// ---------- 系列（套装书折叠） ----------
const activeSeries = ref('')
const selecting = ref(false)
const picked = ref([])
const sheet = ref(null)
const manageOpen = ref(false)

const seriesNames = computed(() =>
  [...new Set(list.value.map((b) => String(b.series || '').trim()).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b, 'zh-Hans-CN')
  )
)
const grouped = computed(() => buildSeries(list.value))
const active = computed(() => grouped.value.groups.find((g) => g.name === activeSeries.value))
const visible = computed(() =>
  props.filtering ? list.value : active.value ? active.value.books : grouped.value.loose
)
const pickedSet = computed(() => new Set(picked.value))
const isGroupPicked = (g) => g.books.every((b) => pickedSet.value.has(b.id))

// 搜索 / 筛选时退出系列内页，避免「明明在筛选却看不到返回」
watch(
  () => props.filtering,
  (on) => {
    if (on) activeSeries.value = ''
  }
)

function startSelect() {
  selecting.value = true
  picked.value = []
  activeSeries.value = ''
  haptic(8)
}
function cancelSelect() {
  selecting.value = false
  picked.value = []
}
function togglePick(id) {
  const i = picked.value.indexOf(id)
  if (i >= 0) picked.value.splice(i, 1)
  else picked.value.push(id)
  haptic(6)
}
function onTile(book) {
  if (selecting.value) return togglePick(book.id)
  openBook(book)
}

/** 长按单本：进入多选并选中这本，随后可在「管理」里归入系列或删除 */
function onLongPress(book) {
  if (!selecting.value) startSelect()
  if (!pickedSet.value.has(book.id)) togglePick(book.id)
}

/** 点工具栏「管理」：打开管理弹窗 */
function openManage() {
  if (!picked.value.length) return
  manageOpen.value = true
  haptic(8)
}

/** 管理弹窗 → 归入系列 */
function manageSeries() {
  manageOpen.value = false
  openAssign(picked.value)
}

/** 管理弹窗 → 移出系列 */
async function manageRemove() {
  manageOpen.value = false
  await doAssign(picked.value, '')
}

/** 管理弹窗 → 彻底删除：删完退出多选 */
async function manageDelete() {
  manageOpen.value = false
  const books = list.value.filter((b) => pickedSet.value.has(b.id))
  const ok = await purgeBooksPermanently(books, () => emit('changed'))
  if (ok) cancelSelect()
}
function onFolder(group) {
  haptic(8)
  if (selecting.value) {
    const ids = group.books.map((b) => b.id)
    const all = isGroupPicked(group)
    picked.value = all
      ? picked.value.filter((id) => !ids.includes(id))
      : [...new Set([...picked.value, ...ids])]
    return
  }
  activeSeries.value = group.name
}
function openAssign(ids, initial = '') {
  if (!ids.length) return
  sheet.value = { ids: [...ids], initial, title: initial ? '重命名系列' : '归入系列' }
}
async function doAssign(ids, name) {
  sheet.value = null
  try {
    await api.assignSeries(ids, name)
    showToast(name ? `已归入《${name}》` : '已移出系列')
    haptic(10)
    if (!name) activeSeries.value = ''
    cancelSelect()
    emit('changed')
  } catch (e) {
    showToast('操作失败：' + (e.message || '网络异常'))
  }
}
async function detect() {
  const groups = detectSeries(list.value).filter((g) => !seriesNames.value.includes(g.name))
  if (!groups.length) return showToast('没发现明显的套装，可以点「归入系列」自己勾选')
  let total = 0
  for (const g of groups) {
    const ok = await askConfirm({
      title: '归入系列',
      message: `《${g.name}》共 ${g.books.length} 本：\n${g.books.map((b) => '· ' + b.title).join('\n')}\n\n把这几本归成同一个系列？`,
      okText: '归组'
    })
    if (!ok) continue
    try {
      await api.assignSeries(g.books.map((b) => b.id), g.name)
      total += g.books.length
    } catch (e) {
      /* 单组失败不影响其它组 */
    }
  }
  if (total) {
    showToast(`已归组 ${total} 本`)
    emit('changed')
  } else {
    showToast('没有归组')
  }
}
</script>

<template>
  <div v-if="!list.length && !orphans.length" class="empty">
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

  <template v-else>
    <div class="shelf-tools">
      <template v-if="selecting">
        <span class="shelf-picked">已选 {{ picked.length }} 本</span>
      </template>
      <template v-else>
        <button class="btn sm" @click="detect">自动识别套装</button>
        <button class="btn sm" @click="startSelect">多选管理</button>
      </template>
    </div>

    <div v-if="active && !filtering" class="series-head">
      <button class="series-back" @click="activeSeries = ''">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="m15 18-6-6 6-6" />
        </svg>
        全部
      </button>
      <div class="series-info">
        <b>{{ active.name }}</b>
        <span>{{ active.books.length }} 本{{ missingVolumes(active) ? ' · ' + missingVolumes(active) : '' }}</span>
      </div>
      <button class="btn sm" @click="openAssign(active.books.map((b) => b.id), active.name)">重命名</button>
    </div>

    <div class="book-grid">
      <!-- 书库已删、本机仍留着下载副本：置顶显示，一眼能看到 -->
      <template v-if="!filtering && !active && orphans.length">
        <BookTile
          v-for="book in orphans"
          :key="'orphan-' + book.id"
          :book="book"
          :meta="subtitle(book)"
          :format="formatTag(book.filename)"
          :cached="!!cached[book.filename]"
          :removed="true"
          @open="openBook(book)"
          @longpress="onRemovedLongPress(book)"
        >
          <template #action>
            <button
              v-if="cached[book.filename]"
              class="tile-action is-cached"
              aria-label="删除本机文件"
              title="删除本机文件"
              @click.stop="removeLocal(book)"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 7h16" />
                <path d="M9 7V5h6v2" />
                <path d="M6 7l1 13h10l1-13" />
                <path d="M10 11v5M14 11v5" />
              </svg>
            </button>
          </template>
        </BookTile>
      </template>

      <template v-if="!filtering && !active">
        <SeriesFolder
          v-for="g in grouped.groups"
          :key="'s-' + g.name"
          :group="g"
          :selectable="selecting"
          :selected="isGroupPicked(g)"
          @open="onFolder"
        />
      </template>

      <BookTile
        v-for="book in visible"
        :key="book.id"
        :book="book"
        :meta="subtitle(book)"
        :format="formatTag(book.filename)"
        :cached="!!cached[book.filename]"
        :selectable="selecting"
        :selected="pickedSet.has(book.id)"
        @open="onTile(book)"
        @longpress="onLongPress(book)"
      >
        <template #action>
          <button
            v-if="cached[book.filename]"
            class="tile-action is-cached"
            aria-label="删除本机文件"
            title="删除本机文件"
            @click.stop="removeLocal(book)"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 7h16" />
              <path d="M9 7V5h6v2" />
              <path d="M6 7l1 13h10l1-13" />
              <path d="M10 11v5M14 11v5" />
            </svg>
          </button>
          <button v-else class="tile-action" aria-label="下载到本机" title="下载到本机" @click.stop="download(book)">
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

  <SeriesSheet
    v-if="sheet"
    :title="sheet.title"
    :initial="sheet.initial"
    :suggestions="seriesNames"
    @submit="(name) => doAssign(sheet.ids, name)"
    @close="sheet = null"
  />

  <ManageSheet
    v-if="manageOpen"
    :count="picked.length"
    :in-series="!!(active && !props.filtering)"
    @series="manageSeries"
    @remove="manageRemove"
    @delete="manageDelete"
    @close="manageOpen = false"
  />

  <div v-if="selecting" class="selection-fab">
    <button class="btn primary fab-btn" :disabled="!picked.length" @click="openManage">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 7h16M4 12h16M4 17h10" />
        <circle cx="18" cy="17" r="2.4" />
      </svg>
      管理
    </button>
    <button class="btn fab-btn" @click="cancelSelect">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
      取消
    </button>
  </div>
</template>
