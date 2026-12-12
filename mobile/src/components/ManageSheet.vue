<script setup>
import { computed } from 'vue'

const props = defineProps({
  count: { type: Number, default: 0 },
  /** 当前是否处于某个系列内（决定"移出系列"入口是否可用） */
  inSeries: { type: Boolean, default: false }
})
const emit = defineEmits(['series', 'remove', 'delete', 'close'])

const title = computed(() => `管理选中的 ${props.count} 本`)
</script>

<template>
  <div class="sheet-mask" @click.self="emit('close')">
    <div class="sheet manage-sheet">
      <div class="sheet-handle"></div>
      <h2>{{ title }}</h2>
      <p class="sheet-tip">选择要对这些书执行的操作。</p>

      <div class="manage-actions">
        <button class="action" @click="emit('series')">
          <span class="action-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
          </span>
          <span class="action-text">
            <b>归入系列</b>
            <span>选一个系列，同一套书在书架上折叠成文件夹</span>
          </span>
        </button>

        <button v-if="inSeries" class="action" @click="emit('remove')">
          <span class="action-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4" />
              <path d="M12 3v12M8 7l4-4 4 4" />
            </svg>
          </span>
          <span class="action-text">
            <b>移出系列</b>
            <span>从当前系列移出，回到书架散书列表</span>
          </span>
        </button>

        <button class="action action-danger" @click="emit('delete')">
          <span class="action-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            </svg>
          </span>
          <span class="action-text">
            <b>彻底删除</b>
            <span>从书架直接删除，不进回收站、不可恢复</span>
          </span>
        </button>
      </div>

      <button class="btn manage-cancel" @click="emit('close')">取消</button>
    </div>
  </div>
</template>
