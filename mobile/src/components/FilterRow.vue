<script setup>
import { computed } from 'vue'
import { effectiveStatus } from '../bookState'

const props = defineProps({
  books: { type: Array, default: () => [] },
  status: { type: String, default: '' },
  tag: { type: String, default: '' }
})
const emit = defineEmits(['update:status', 'update:tag'])

const STATUS_ORDER = ['在读', '想读', '已读', '未读过']

const statusCounts = computed(() => {
  const map = {}
  for (const b of props.books) {
    // 有进度但没手动标记的书也计入「在读」，不然筛选里会漏掉
    const key = effectiveStatus(b) || '未标记'
    map[key] = (map[key] || 0) + 1
  }
  return map
})

const statusList = computed(() => {
  const known = STATUS_ORDER.filter((s) => statusCounts.value[s])
  // 数据里出现的其它写法（例如「已读完」）跟在后面，不要静默丢掉
  const extra = Object.keys(statusCounts.value).filter(
    (s) => !STATUS_ORDER.includes(s) && s !== '未标记'
  )
  const names = known.includes('在读') ? [...known, ...extra] : ['在读', ...known, ...extra]
  const out = names.map((name) => ({ name, count: statusCounts.value[name] || 0 }))
  if (statusCounts.value['未标记']) out.push({ name: '未标记', count: statusCounts.value['未标记'] })
  return out
})

const tags = computed(() => {
  const map = {}
  for (const b of props.books) {
    for (const t of b.tags || []) {
      const name = String(t).trim()
      if (name) map[name] = (map[name] || 0) + 1
    }
  }
  return Object.entries(map).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }))
})

function pickStatus(name) {
  emit('update:status', props.status === name ? '' : name)
}
function pickTag(name) {
  emit('update:tag', props.tag === name ? '' : name)
}
</script>

<template>
  <div v-if="books.length && (statusList.length || tags.length)" class="filter-row">
    <button class="chip" :class="{ on: !status }" @click="pickStatus('')">全部</button>
    <button v-for="s in statusList" :key="s.name" class="chip" :class="{ on: status === s.name }" @click="pickStatus(s.name)">
      {{ s.name }}<i>{{ s.count }}</i>
    </button>
    <span v-if="tags.length" class="chip-divider"></span>
    <button v-for="t in tags" :key="t.name" class="chip tag-chip" :class="{ on: tag === t.name }" @click="pickTag(t.name)">
      #{{ t.name }}<i>{{ t.count }}</i>
    </button>
    <button v-if="status || tag" class="chip clear-chip" @click="pickStatus(''); emit('update:tag', '')">清空</button>
  </div>
</template>
