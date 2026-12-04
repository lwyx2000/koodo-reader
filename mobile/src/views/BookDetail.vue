<script setup>
import { reactive, ref } from 'vue'
import { api } from '../api'
import { saveBook, deleteBook } from '../db'
import { effectiveStatus } from '../bookState'
import { showToast } from '../ui/toast'
import { useCoverSrc } from '../reader/coverSource'

const props = defineProps({ book: { type: Object, required: true } })
const emit = defineEmits(['close', 'read', 'updated'])

const form = reactive({
  ...props.book,
  // 有进度但没标状态的书，详情里也显示成「在读」，和书架保持一致
  status: props.book.status || effectiveStatus(props.book),
  tagText: (props.book.tags || []).join('、')
})
const coverSrc = useCoverSrc(() => form.cover_url)
const syncing = ref(false)

/** 从 EPUB 文件里读书名/作者/出版社和封面，只补空缺、不覆盖手填字段 */
async function syncMeta() {
  if (syncing.value || !form.filename) return
  syncing.value = true
  try {
    const res = await api.enrichBook(form.id)
    if (res.error) {
      showToast(res.error)
      return
    }
    const updated = res.updated || {}
    const names = { title: '书名', author: '作者', publisher: '出版社', cover_url: '封面' }
    const filled = Object.keys(updated).map((k) => names[k] || k)
    // 服务端已改好并返回最新记录：本地直接落库但不入同步队列，
    // 避免待推送的旧副本反向覆盖服务端结果。
    const latest = res.book || { ...form, ...updated }
    await saveBook(latest, false)
    for (const k of ['title', 'author', 'publisher', 'cover_url']) {
      if (k in latest) form[k] = latest[k]
    }
    form.tagText = (latest.tags || []).join('、')
    emit('updated', latest)
    showToast(filled.length ? '已更新：' + filled.join('、') : (res.message || '信息已经是最新的'))
  } catch (e) {
    showToast('同步失败：' + (e.message || '请确认已连接后端'))
  } finally {
    syncing.value = false
  }
}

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

function remove() {
  if (!confirm('确定删除这本书？')) return
  deleteBook(form.id)
  emit('close')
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
      <img v-if="coverSrc" class="detail-cover" :src="coverSrc" alt="" />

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
        <label>标签（用顿号或逗号分隔）</label>
        <input v-model="form.tagText" />
        <label>备注</label>
        <textarea v-model="form.note" rows="4"></textarea>
      </div>

    </div>

    <div class="detail-footer">
      <button v-if="form.type === 'ebook' && form.filename" class="btn primary" @click="startRead">开始阅读</button>
      <button class="btn" @click="save">保存</button>
      <button
        v-if="form.type === 'ebook' && form.filename"
        class="btn"
        :disabled="syncing"
        title="从 EPUB 文件里读取书名、作者、出版社与封面，只填补空缺"
        @click="syncMeta"
      >{{ syncing ? '同步中…' : '同步封面信息' }}</button>
      <a v-if="form.type === 'ebook' && form.filename" class="btn" :href="api.downloadUrl(form.filename)" download>下载</a>
    </div>
  </div>
</template>
