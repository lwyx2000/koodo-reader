<script setup>
import { computed } from 'vue'
import { api } from '../api'
import { missingVolumes } from '../series'

const props = defineProps({
  group: { type: Object, required: true },
  selectable: { type: Boolean, default: false },
  selected: { type: Boolean, default: false }
})
defineEmits(['open'])

const count = computed(() => props.group.books.length)
const first = computed(() => props.group.books[0] || {})
const reading = computed(() => props.group.books.filter((b) => b.status === '在读').length)
const missing = computed(() => missingVolumes(props.group))

function letter(title) {
  const clean = String(title || '').replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '').trim()
  return clean ? clean.slice(0, 1).toUpperCase() : '套'
}
</script>

<template>
  <div class="book-tile series-tile" :class="{ 'is-selected': selected }" @click="$emit('open', group)">
    <div class="tile-cover folder-cover">
      <span class="folder-sheet s2"></span>
      <span class="folder-sheet s1"></span>
      <span class="folder-front">
        <img
          v-if="first.cover_url"
          class="tile-img"
          :src="api.coverUrl(first.cover_url)"
          alt=""
          loading="lazy"
        />
        <span v-else class="tile-ph"><span>{{ letter(first.title) }}</span></span>
        <b class="folder-count">{{ count }}</b>
      </span>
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
    </div>

    <div class="tile-title" :title="group.name">{{ group.name }}</div>

    <div class="tile-meta">
      <span class="tag tag-series">系列</span>
      <span class="tag">{{ count }} 本</span>
      <span v-if="reading" class="tag live">在读 {{ reading }}</span>
    </div>
    <div v-if="missing" class="tile-meta">
      <span class="tag tag-plain">{{ missing }}</span>
    </div>
  </div>
</template>
