<script setup>
import { ref } from 'vue'
import { getBase, setBase, api } from '../api'

const emit = defineEmits(['close'])
const base = ref(getBase())
const result = ref('')

async function test() {
  result.value = '测试中…'
  try {
    await api.health()
    result.value = '连接成功'
  } catch (e) {
    result.value = '连接失败：' + e.message
  }
}

function save() {
  setBase(base.value)
  emit('close')
}
</script>

<template>
  <div class="detail">
    <div class="row" style="justify-content: space-between">
      <button class="btn sm" @click="emit('close')">返回</button>
      <b>设置</b>
      <span></span>
    </div>
    <label>局域网网关地址</label>
    <input v-model="base" placeholder="http://192.168.3.53:8102" />
    <p class="muted">APK 可离线使用，数据先本机缓存；回到局域网后点顶部「同步」上传。</p>
    <div class="row">
      <button class="btn" @click="test">测试连接</button>
      <button class="btn primary" @click="save">保存</button>
    </div>
    <p>{{ result }}</p>
  </div>
</template>
