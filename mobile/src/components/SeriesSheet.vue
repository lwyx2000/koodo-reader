<script setup>
import { computed, ref } from 'vue'

const props = defineProps({
  title: { type: String, default: '归入系列' },
  initial: { type: String, default: '' },
  suggestions: { type: Array, default: () => [] },
  removable: { type: Boolean, default: false }
})
const emit = defineEmits(['submit', 'close'])

const value = ref(props.initial || '')
const tips = computed(() =>
  props.suggestions
    .filter((s) => s && s !== props.initial)
    .filter((s) => (value.value.trim() ? s.includes(value.value.trim()) : true))
    .slice(0, 6)
)

function submit() {
  const v = value.value.trim()
  if (!v) return
  emit('submit', v)
}
</script>

<template>
  <div class="sheet-mask" @click.self="emit('close')">
    <div class="sheet">
      <div class="sheet-handle"></div>
      <h2>{{ title }}</h2>
      <p class="sheet-tip">同一系列的书用同一个名字，书架上就会折叠成一个文件夹。</p>

      <input
        v-model="value"
        class="series-input"
        placeholder="例如：罗马人的故事"
        @keyup.enter="submit"
      />

      <div v-if="tips.length" class="series-chips">
        <button v-for="s in tips" :key="s" class="chip" @click="value = s">{{ s }}</button>
      </div>

      <div class="row series-actions">
        <button class="btn" @click="emit('close')">取消</button>
        <button v-if="removable" class="btn danger" @click="emit('submit', '')">移出系列</button>
        <button class="btn primary" :disabled="!value.trim()" @click="submit">确定</button>
      </div>
    </div>
  </div>
</template>
