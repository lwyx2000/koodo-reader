<script setup>
import { computed, onBeforeUnmount } from 'vue'
import { effectiveStatus, isReading as bookIsReading, progressPct } from '../bookState'
import { useCoverSrc } from '../reader/coverSource'
import { haptic } from '../haptics'

const props = defineProps({
  book: { type: Object, required: true },
  /** 副信息：电子书为「作者 · 大小」，实体书为「作者 · 出版社」 */
  meta: { type: String, default: '' },
  /** 格式徽标：EPUB / PDF / MOBI… */
  format: { type: String, default: '' },
  /** 文件已缓存到本机，离线也能翻 */
  cached: { type: Boolean, default: false },
  /** 服务端已删除，仅本机留存：显示红色角标提示 */
  removed: { type: Boolean, default: false },
  /** 整理模式：显示勾选标记 */
  selectable: { type: Boolean, default: false },
  selected: { type: Boolean, default: false }
})
const emit = defineEmits(['open', 'longpress'])

// 长按识别：触屏和鼠标都支持。长按后要吞掉随后的 click，避免又打开详情。
let lpTimer = null
let lpStart = null
let lpFired = false
let lastTouchAt = 0

function lpDown(e) {
  if (props.selectable) return // 整理模式下点一下是勾选，不触发长按
  const isTouch = !!(e.touches && e.touches.length)
  if (isTouch) lastTouchAt = Date.now()
  // 触摸后会补发合成的 mouse 事件，忽略掉，免得长按后又把详情打开
  else if (Date.now() - lastTouchAt < 800) return
  if (e.button != null && e.button !== 0) return // 只认主键/触摸
  const pt = e.touches ? e.touches[0] : e
  lpStart = { x: pt.clientX, y: pt.clientY }
  lpFired = false
  clearTimeout(lpTimer)
  lpTimer = setTimeout(() => {
    lpTimer = null
    lpFired = true
    haptic(14)
    emit('longpress', props.book)
  }, 520)
}

function lpMove(e) {
  if (!lpStart) return
  const pt = e.touches ? e.touches[0] : e
  if (Math.abs(pt.clientX - lpStart.x) > 10 || Math.abs(pt.clientY - lpStart.y) > 10) lpCancel()
}

function lpCancel() {
  clearTimeout(lpTimer)
  lpTimer = null
  lpStart = null
}

function onClick() {
  if (lpFired) {
    lpFired = false
    return
  }
  emit('open', props.book)
}

onBeforeUnmount(lpCancel)

/** 手动标了「在读」，或者已经有进度（1%~99.5%），都算在读 */
const reading = computed(() => bookIsReading(props.book))
const statusText = computed(() => effectiveStatus(props.book))

const letter = computed(() => {
  const clean = String(props.book.title || '')
    .trim()
    .replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '')
  return clean ? clean.slice(0, 1).toUpperCase() : '书'
})

const pct = computed(() => progressPct(props.book))

const progressLabel = computed(() => {
  if (!pct.value) return ''
  if (pct.value >= 99.5) return '已读完'
  if (pct.value < 1) return '不到 1%'
  return Math.round(pct.value) + '%'
})

const tags = computed(() => (props.book.tags || []).slice(0, 2))

// 封面优先读本机缓存，离线也能显示；api 已从模板移除，改由 composable 解析
const coverSrc = useCoverSrc(() => props.book.cover_url)
</script>

<template>
  <div
    class="book-tile"
    :class="{ 'is-selected': selected }"
    @click="onClick"
    @touchstart.passive="lpDown"
    @touchmove.passive="lpMove"
    @touchend="lpCancel"
    @touchcancel="lpCancel"
    @mousedown="lpDown"
    @mousemove="lpMove"
    @mouseup="lpCancel"
    @mouseleave="lpCancel"
    @contextmenu.prevent
  >
    <div class="tile-cover" :class="{ 'is-reading': reading }">
      <img
        v-if="coverSrc"
        class="tile-img"
        :src="coverSrc"
        alt=""
        loading="lazy"
      />
      <div v-else class="tile-ph"><span>{{ letter }}</span></div>
      <span v-if="reading" class="tile-flag">在读</span>
      <span v-if="selectable" class="pick-badge" :class="{ on: selected }">
        <svg
          v-if="selected"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="3"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="m5 13 4 4L19 7" />
        </svg>
      </span>
      <slot v-if="!selectable" name="action" />
    </div>

    <div class="tile-title" :title="book.title">{{ book.title }}</div>

    <div class="tile-meta">
      <span v-if="removed" class="tag tag-removed">书库已删 · 仅本地</span>
      <span v-if="book.pendingUpload" class="tag">待上传</span>
      <span v-if="format" class="tag tag-fmt">{{ format }}</span>
      <span v-if="statusText" class="tag" :class="{ live: reading }">{{ statusText }}</span>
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
