<script setup>
import { computed, ref, watch } from 'vue'
import { api } from '../api'
import BookTile from '../components/BookTile.vue'
import SeriesFolder from '../components/SeriesFolder.vue'
import SeriesSheet from '../components/SeriesSheet.vue'
import ManageSheet from '../components/ManageSheet.vue'
import { buildSeries, detectSeries, missingVolumes } from '../series'
import { showToast } from '../ui/toast'
import { askConfirm } from '../ui/confirm'
import { haptic } from '../haptics'
import { purgeBooksPermanently } from '../purge'

const props = defineProps({
  books: { type: Array, default: () => [] },
  query: { type: String, default: '' },
  filtering: { type: Boolean, default: false }
})
const emit = defineEmits(['open', 'import', 'changed'])
const list = computed(() => props.books.filter((b) => b.type === 'physical'))

function subtitle(book) {
  return [book.author, book.publisher].filter(Boolean).join(' · ') || `ISBN ${book.isbn || '—'}`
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
  emit('open', book)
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

/** 管理弹窗 → 归入系列：关掉管理弹窗，打开系列选择 */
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
        :selectable="selecting"
        :selected="pickedSet.has(book.id)"
        @open="onTile(book)"
        @longpress="onLongPress(book)"
      />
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
