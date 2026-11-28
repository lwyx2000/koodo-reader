<script setup>
import { reactive } from 'vue'
import { api } from '../api'
import { saveBook, deleteBook } from '../db'

const props = defineProps({ book: { type: Object, required: true } })
const emit = defineEmits(['close'])

const form = reactive({
  ...props.book,
  tagText: (props.book.tags || []).join('、')
})

function save() {
  const tags = form.tagText.split(/[、,，]/).map((s) => s.trim()).filter(Boolean)
  saveBook({ ...form, tags })
  emit('close')
}

function remove() {
  if (!confirm('确定删除这本书？')) return
  deleteBook(form.id)
  emit('close')
}
</script>

<template>
  <div class="detail">
    <div class="row" style="justify-content: space-between">
      <button class="btn sm" @click="emit('close')">返回</button>
      <b>{{ form.type === 'ebook' ? '电子书详情' : '实体书详情' }}</b>
      <button class="btn sm danger" @click="remove">删除</button>
    </div>

    <div style="text-align: center; margin: 14px 0">
      <img v-if="form.cover_url" :src="api.coverUrl(form.cover_url)" alt="" />
    </div>

    <label>书名</label>
    <input v-model="form.title" />
    <label>作者</label>
    <input v-model="form.author" />
    <label>出版社</label>
    <input v-model="form.publisher" />
    <label>ISBN</label>
    <input v-model="form.isbn" />
    <div class="row">
      <div style="flex: 1"><label>出版年</label><input v-model.number="form.year" type="number" /></div>
      <div style="flex: 1"><label>页数</label><input v-model.number="form.pages" type="number" /></div>
    </div>
    <label>阅读状态</label>
    <select v-model="form.status">
      <option value="">未标记</option><option>想读</option><option>在读</option><option>已读</option>
    </select>
    <label>标签（用顿号或逗号分隔）</label>
    <input v-model="form.tagText" />
    <label>备注</label>
    <textarea v-model="form.note" rows="4"></textarea>

    <div class="row" style="margin-top: 16px">
      <button class="btn primary" @click="save">保存</button>
      <a v-if="form.type === 'ebook' && form.filename" class="btn" :href="api.downloadUrl(form.filename)" download>下载电子书</a>
    </div>
  </div>
</template>
