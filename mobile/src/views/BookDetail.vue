<script setup>
import { reactive, ref } from 'vue'
import { api } from '../api'
import { saveBook, deleteBook } from '../db'
import { effectiveStatus } from '../bookState'
import { showToast } from '../ui/toast'
import { askConfirm } from '../ui/confirm'
import { useCoverSrc } from '../reader/coverSource'

const props = defineProps({ book: { type: Object, required: true } })
const emit = defineEmits(['close', 'read', 'updated', 'saved'])

const syncing = ref(false)
// 用户是否在详情里动过「系列」。没动过就不能把本地旧的 series 推上去，
// 否则会把电脑上刚归好的系列清空（本地还没同步到那个分组）。
const seriesTouched = ref(false)

const form = reactive({
  ...props.book,
  // 有进度但没标状态的书，详情里也显示成「在读」，和书架保持一致
  status: props.book.status || effectiveStatus(props.book),
  series: props.book.series || '',
  tagText: (props.book.tags || []).join('、')
})
const coverSrc = useCoverSrc(() => form.cover_url)

function formatSize(bytes) {
  const n = Number(bytes || 0)
  if (!n) return '未知大小'
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  return Math.max(1, Math.round(n / 1024)) + ' KB'
}

function persisted() {
  const tags = form.tagText.split(/[、,，]/).map((s) => s.trim()).filter(Boolean)
  const record = { ...form, tags }
  // 编辑必须推进 updated_at：服务端靠它判断谁更新，也能让其它设备增量同步到本次改动。
  record.updated_at = new Date().toISOString()
  if (!seriesTouched.value) {
    // 系列是共享字段：本地可能落后于服务端，没动过就别带上去覆盖别人归好的组。
    delete record.series
  } else {
    record.series = String(form.series || '').trim()
    record.seriesTouched = true
  }
  saveBook(record)
  return record
}

function save() {
  persisted()
  emit('close')
}

function startRead() {
  const record = persisted()
  emit('read', record)
}

async function remove() {
  const ok = await askConfirm({
    title: '删除这本书',
    message: `确定删除《${form.title || '这本书'}》？书架和回收站里的记录都会移除。`,
    okText: '删除',
    danger: true
  })
  if (!ok) return
  deleteBook(form.id)
  emit('close')
}

/** 同步封面：服务端优先读 EPUB 内嵌，PDF/mobi 等按书名联网查 */
async function syncCover(force = false) {
  if (syncing.value) return
  syncing.value = true
  try {
    const res = await api.enrichBook(form.id, force)
    if (res && res.error) {
      showToast('同步失败：' + res.error, 3500)
      return
    }
    const book = res && res.book ? res.book : null
    const updated = (res && res.updated) || {}
    if (book) {
      // 服务端已写好，本地静默更新，避免同步时把旧封面推回去
      const local = { ...props.book, ...book, updated_at: book.updated_at || new Date().toISOString() }
      await saveBook(local, false)
      Object.assign(form, book)
      form.tagText = (book.tags || []).join('、')
    } else {
      Object.assign(form, updated)
    }
    emit('saved')
    const n = Object.keys(updated).length
    if (n) showToast(`已同步 ${n} 项信息`)
    else showToast((res && res.message) || '信息与现有记录一致')
  } catch (e) {
    showToast('同步失败：' + ((e && e.message) || '请确认书库服务可用'), 3500)
  } finally {
    syncing.value = false
  }
}
</script>

<template>
  <div class="detail">
    <div class="detail-header">
      <button class="icon-btn" @click="emit('close')" aria-label="返回" title="返回">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 18l-6-6 6-6" />
        </svg>
      </button>
      <b class="detail-title">{{ form.type === 'ebook' ? '电子书详情' : '实体书详情' }}</b>
      <button class="icon-btn" @click="remove" aria-label="删除" title="删除" style="color: var(--danger)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 6h18" />
          <path d="M8 6V4h8v2" />
          <path d="M19 6l-1 14H6L5 6" />
          <path d="M10 11v6M14 11v6" />
        </svg>
      </button>
    </div>

    <div class="detail-body">
      <div class="detail-cover-wrap">
        <img v-if="coverSrc" class="detail-cover" :src="coverSrc" alt="" />
        <button
          v-if="form.type === 'ebook' && form.filename"
          class="btn detail-sync-btn"
          :disabled="syncing"
          @click="syncCover(!!form.cover_url)"
        >
          {{ syncing ? '正在查找封面…' : form.cover_url ? '重新同步封面' : '同步封面' }}
        </button>
      </div>

      <div class="settings-card">
        <div class="type-row">
          <span class="type-chip">{{ form.type === 'ebook' ? '电子书' : '实体书' }}</span>
          <span class="muted">{{ form.type === 'ebook' ? '电子文件，可下载到本机' : '纸质藏书，记录 ISBN 与书目信息' }}</span>
        </div>

        <div v-if="form.type === 'ebook'" class="progress" style="margin: 4px 0 10px">
          <div class="progress-bar">
            <i :style="{ width: Math.min(100, Number(form.progress || 0)) + '%' }"></i>
          </div>
          <span class="progress-text" :class="{ done: Number(form.progress || 0) >= 99.5 }">
            {{ !form.progress ? '尚未开始阅读' : Number(form.progress) >= 99.5 ? '已读完' : Number(form.progress) < 1 ? '刚读到开头' : '读到 ' + Math.round(form.progress) + '%' }}
          </span>
        </div>

        <label>书名</label>
        <input v-model="form.title" />
        <label>作者</label>
        <input v-model="form.author" />
        <label>出版社</label>
        <input v-model="form.publisher" />

        <template v-if="form.type === 'physical'">
          <label>ISBN</label>
          <input v-model="form.isbn" />
          <div class="row">
            <div style="flex: 1"><label>出版年</label><input v-model.number="form.year" type="number" /></div>
            <div style="flex: 1"><label>页数</label><input v-model.number="form.pages" type="number" /></div>
          </div>
        </template>

        <template v-else>
          <label>电子书文件</label>
          <div class="file-info">
            <span class="file-name">{{ form.filename || '未关联文件' }}</span>
            <span class="muted">{{ formatSize(form.filesize) }}</span>
          </div>
        </template>

        <label>阅读状态</label>
        <select v-model="form.status">
          <option value="">未标记</option><option>想读</option><option>在读</option><option>已读</option>
        </select>
        <label>系列 / 丛书</label>
        <input v-model="form.series" @input="seriesTouched = true" placeholder="同一套书填同一个名字，书架上会折叠成文件夹" />
        <label>标签（用顿号或逗号分隔）</label>
        <input v-model="form.tagText" />
        <label>备注</label>
        <textarea v-model="form.note" rows="4"></textarea>
      </div>

    </div>

    <div class="detail-footer">
      <button v-if="form.type === 'ebook' && form.filename" class="btn primary" @click="startRead">开始阅读</button>
      <button class="btn" @click="save">保存</button>
      <a v-if="form.type === 'ebook' && form.filename" class="btn" :href="api.downloadUrl(form.filename)" download>下载</a>
    </div>
  </div>
</template>
