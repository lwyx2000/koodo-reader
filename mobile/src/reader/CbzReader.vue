<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps({
  pages: { type: Array, default: () => [] },
  startPct: { type: Number, default: 0 }
})
const emit = defineEmits(['progress', 'toggle'])

const scroller = ref(null)
const current = ref(1)
let timer = 0
let ro = null

const total = () => props.pages.length

function report() {
  const el = scroller.value
  if (!el) return
  const max = Math.max(1, el.scrollHeight - el.clientHeight)
  const pct = Math.min(1, Math.max(0, el.scrollTop / max))
  emit('progress', { pct, page: current.value, total: total() })
}

function onScroll() {
  const el = scroller.value
  if (!el) return
  const mid = el.scrollTop + el.clientHeight * 0.4
  const imgs = el.querySelectorAll('img')
  let found = 1
  imgs.forEach((img, i) => {
    if (img.offsetTop <= mid) found = i + 1
  })
  current.value = found
  clearTimeout(timer)
  timer = setTimeout(report, 120)
}

onMounted(() => {
  if (scroller.value) {
    scroller.value.addEventListener('scroll', onScroll, { passive: true })
    ro = new ResizeObserver(() => report())
    ro.observe(scroller.value)
  }
  if (props.startPct > 0) {
    setTimeout(() => {
      const el = scroller.value
      if (!el) return
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight) * props.startPct
      onScroll()
    }, 120)
  }
  setTimeout(report, 60)
})

function flush() {
  clearTimeout(timer)
  if (total()) report()
}

onBeforeUnmount(() => {
  clearTimeout(timer)
  if (ro) ro.disconnect()
  if (scroller.value) scroller.value.removeEventListener('scroll', onScroll)
})

defineExpose({
  flush,
  scrollBy: (dir, instant = false) => {
    if (!scroller.value) return
    scroller.value.scrollBy({ top: dir * scroller.value.clientHeight * 0.95, behavior: instant ? 'auto' : 'smooth' })
  },
  next: (instant) => {
    if (!scroller.value) return
    scroller.value.scrollBy({ top: scroller.value.clientHeight * 0.95, behavior: instant ? 'auto' : 'smooth' })
  },
  prev: (instant) => {
    if (!scroller.value) return
    scroller.value.scrollBy({ top: -scroller.value.clientHeight * 0.95, behavior: instant ? 'auto' : 'smooth' })
  },
  seek: (pct) => {
    if (!scroller.value) return
    const max = Math.max(0, scroller.value.scrollHeight - scroller.value.clientHeight)
    scroller.value.scrollTo({ top: max * pct, behavior: 'auto' })
  }
})
</script>

<template>
  <div ref="scroller" class="cbz-scroll" @click="emit('toggle')">
    <img v-for="(p, i) in pages" :key="p.name" :src="p.url" class="cbz-page" loading="lazy" alt="" :data-index="i" />
  </div>
</template>
