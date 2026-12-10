<script setup>
import { useCoverSrc } from '../reader/coverSource'

// 列表里用的封面：优先本机缓存，离线也能显示；没缓存过就交给调用方的占位插槽。
// 单本书的页面（书架格子、详情页）直接用 useCoverSrc，这里只是为了在 v-for 里复用。
const props = defineProps({
  url: { type: String, default: '' }
})

// 根节点有两个（img / 占位插槽），class 之类要手动转给 img
defineOptions({ inheritAttrs: false })

const src = useCoverSrc(() => props.url)
</script>

<template>
  <img v-if="src" :src="src" alt="" loading="lazy" v-bind="$attrs" />
  <slot v-else />
</template>
