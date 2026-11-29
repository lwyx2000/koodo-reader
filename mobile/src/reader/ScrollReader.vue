<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  html: { type: String, default: '' },
  settings: { type: Object, required: true },
  startPct: { type: Number, default: 0 }
})
const emit = defineEmits(['progress', 'toggle', 'ready', 'next', 'prev'])

const scroller = ref(null)
let timer = 0
let restored = false

function report() {
  const el = scroller.value
  if (!el) return
  const max = Math.max(1, el.scrollHeight - el.clientHeight)
  const pct = Math.min(1, Math.max(0, el.scrollTop / max))
  emit('progress', { pct })
}

function onScroll() {
  clearTimeout(timer)
  timer = setTimeout(report, 120)
}

function onTap(e) {
  const tag = (e.target && e.target.tagName) || ''
  if (tag === 'A') return
  emit('toggle')
}

/* 左右滑动翻页；纵向滚动是原生行为，不做拦截 */
let swipeX = 0
let swipeY = 0
let swiping = false

function onSwipeStart(e) {
  if (e.touches.length !== 1) return
  swipeX = e.touches[0].clientX
  swipeY = e.touches[0].clientY
  swiping = true
}

function onSwipeEnd(e) {
  if (!swiping) return
  swiping = false
  const t = e.changedTouches[0]
  const dx = t.clientX - swipeX
  const dy = t.clientY - swipeY
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
    emit(dx < 0 ? 'next' : 'prev')
  }
}

onMounted(() => {
  const el = scroller.value
  if (el) el.addEventListener('scroll', onScroll, { passive: true })
  if (props.startPct > 0) {
    setTimeout(() => {
      if (!el) return
      const max = Math.max(0, el.scrollHeight - el.clientHeight)
      el.scrollTop = max * props.startPct
      restored = true
      report()
    }, 80)
  }
  setTimeout(() => emit('ready'), 30)
})

watch(
  () => props.html,
  () => {
    if (!restored) return
    restored = false
  }
)

onBeforeUnmount(() => {
  clearTimeout(timer)
  if (scroller.value) scroller.value.removeEventListener('scroll', onScroll)
})

defineExpose({
  getChapterText: () =>
    scroller.value
      ? (scroller.value.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 20000)
      : '',
  scrollBy: (dir, instant = false) => {
    if (!scroller.value) return
    scroller.value.scrollBy({ top: dir * scroller.value.clientHeight * 0.9, behavior: instant ? 'auto' : 'smooth' })
  },
  next: (instant) => {
    if (!scroller.value) return
    scroller.value.scrollBy({ top: scroller.value.clientHeight * 0.9, behavior: instant ? 'auto' : 'smooth' })
  },
  prev: (instant) => {
    if (!scroller.value) return
    scroller.value.scrollBy({ top: -scroller.value.clientHeight * 0.9, behavior: instant ? 'auto' : 'smooth' })
  },
  seek: (pct) => {
    if (!scroller.value) return
    const max = Math.max(0, scroller.value.scrollHeight - scroller.value.clientHeight)
    scroller.value.scrollTo({ top: max * pct, behavior: 'auto' })
  },
  top: () => {
    if (scroller.value) scroller.value.scrollTop = 0
  }
})
</script>

<template>
  <div ref="scroller" class="text-scroll" @click="onTap" @touchstart.passive="onSwipeStart" @touchend="onSwipeEnd">
    <div
      class="text-page"
      :style="{
        fontSize: settings.fontSize + 'px',
        lineHeight: settings.lineHeight,
        padding: '18px ' + settings.margin + 'px 96px'
      }"
      v-html="html"
    ></div>
  </div>
</template>
