<script setup>
import { ref, reactive } from 'vue'
import { scanIsbn } from '../scanner'
import { api } from '../api'
import { newId, saveBook, queueUpload } from '../db'

const emit = defineEmits(['close', 'imported'])
const busy = ref(false)
const step = ref('menu')
const message = ref('')
const fileInput = ref(null)

const form = reactive({
  isbn: '', title: '', author: '', publisher: '', year: null, pages: null,
  cover_url: '', summary: ''
})

async function scan() {
  busy.value = true
  message.value = '正在扫码…'
  try {
    const isbn = await scanIsbn()
    if (!isbn) { message.value = '未识别到条码'; return }
    form.isbn = isbn
    message.value = '正在查询图书信息…'
    let meta = {}
    try { meta = await api.lookupIsbn(isbn) } catch (e) { meta = { error: e.message } }
    Object.assign(form, {
      title: meta.title || '',
      author: meta.author || '',
      publisher: meta.publisher || '',
      year: meta.year || null,
      pages: meta.pages || null,
      cover_url: meta.cover_url || '',
      summary: meta.summary || ''
    })
    if (!form.title) message.value = '没查到图书信息，请手动填写书名'
    step.value = 'form'
  } finally {
    busy.value = false
  }
}

function savePhysical() {
  if (!form.title.trim()) return (message.value = '请填写书名')
  const now = new Date().toISOString()
  saveBook({
    id: newId(), type: 'physical', title: form.title.trim(), author: form.author,
    publisher: form.publisher, isbn: form.isbn, year: form.year, pages: form.pages,
    cover_url: form.cover_url, summary: form.summary, status: '', tags: [], note: '',
    created_at: now, updated_at: now
  })
  emit('imported')
}

async function onFile(event) {
  const file = event.target.files && event.target.files[0]
  if (!file) return
  busy.value = true
  message.value = '正在导入电子书…'
  const safe = file.name.replace(/[^\w.\u4e00-\u9fa5-]/g, '_')
  const filename = Date.now() + '-' + safe
  const book = {
    id: newId(), type: 'ebook', title: file.name.replace(/\.[^.]+$/, ''),
    filename, filesize: file.size, status: '', tags: [], note: '',
    created_at: new Date().toISOString()
  }
  try {
    await api.upload(filename, file)
    await saveBook(book)
  } catch (e) {
    await queueUpload(filename, file, { ...book, pendingUpload: true })
  }
  emit('imported')
}
</script>

<template>
  <div class="sheet-mask" @click.self="emit('close')">
    <div class="sheet">
      <div class="row" style="justify-content: space-between">
        <h2>{{ step === 'menu' ? '导入图书' : '扫码结果' }}</h2>
        <button class="btn sm" @click="emit('close')">关闭</button>
      </div>

      <template v-if="step === 'menu'">
        <button class="action" :disabled="busy" @click="scan">
          <span style="font-size: 24px">📷</span>
          <span><b>扫码导入实体书</b><span>支持 ISBN 条码与二维码，自动查询图书信息</span></span>
        </button>
        <button class="action" :disabled="busy" @click="fileInput.click()">
          <span style="font-size: 24px">📄</span>
          <span><b>直接导入电子书</b><span>选择 epub / pdf / mobi 等文件，离线时先缓存</span></span>
        </button>
        <input ref="fileInput" type="file" hidden accept=".epub,.pdf,.mobi,.azw3,.azw,.txt,.fb2,.cbz,.cbr,.md,.docx,.html" @change="onFile" />
        <p class="muted">{{ message }}</p>
      </template>

      <template v-else>
        <div class="notice" v-if="message">{{ message }}</div>
        <label>书名</label><input v-model="form.title" />
        <label>作者</label><input v-model="form.author" />
        <label>出版社</label><input v-model="form.publisher" />
        <div class="row">
          <div style="flex: 1"><label>年份</label><input v-model.number="form.year" type="number" /></div>
          <div style="flex: 1"><label>页数</label><input v-model.number="form.pages" type="number" /></div>
        </div>
        <label>ISBN</label><input v-model="form.isbn" />
        <div class="row" style="margin-top: 14px">
          <button class="btn primary" @click="savePhysical">保存为实体书</button>
          <button class="btn" @click="step = 'menu'">重新选择</button>
        </div>
      </template>
    </div>
  </div>
</template>
