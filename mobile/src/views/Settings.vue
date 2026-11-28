<script setup>
import { ref } from 'vue'
import { getBase, setBase, api } from '../api'
import { APP_VERSION, APP_VERSION_CODE, checkUpdate, downloadAndInstall } from '../updater'

const emit = defineEmits(['close'])
const base = ref(getBase())
const result = ref('')
const updateInfo = ref(null)
const updating = ref(false)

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

async function check() {
  result.value = '检查中…'
  const info = await checkUpdate()
  updateInfo.value = info
  result.value = info ? '发现新版本 ' + info.version : '已是最新版本'
}

async function update() {
  if (!updateInfo.value || updating.value) return
  updating.value = true
  result.value = '正在下载安装包…'
  try {
    await downloadAndInstall(updateInfo.value)
    result.value = '安装包已准备好，请按系统提示完成安装'
  } catch (e) {
    result.value = '更新失败：' + e.message
  } finally {
    updating.value = false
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
      <b class="detail-title">设置</b>
      <span style="width: 38px"></span>
    </div>

    <div class="detail-body">
      <div class="settings-card">
        <p class="muted" style="margin-top: 0">当前版本 v{{ APP_VERSION }}（versionCode {{ APP_VERSION_CODE }}）</p>
        <label>局域网网关地址</label>
        <input v-model="base" placeholder="http://192.168.3.53:8102" />
        <p class="muted">APK 可离线使用，数据先本机缓存；回到局域网后点顶部同步按钮上传。</p>
        <div class="row" style="flex-wrap: wrap; margin-top: 14px">
          <button class="btn" @click="test">测试连接</button>
          <button class="btn" @click="check">检查更新</button>
          <button v-if="updateInfo" class="btn primary" :disabled="updating" @click="update">{{ updating ? '下载中…' : '立即更新' }}</button>
          <button class="btn primary" @click="save">保存</button>
        </div>
        <p v-if="result" class="notice" style="margin: 14px 0 0">{{ result }}</p>
      </div>
    </div>
  </div>
</template>
