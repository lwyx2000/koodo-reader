<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick, defineAsyncComponent } from 'vue'
import Ebooks from './views/Ebooks.vue'
import PhysicalBooks from './views/PhysicalBooks.vue'
import Summary from './views/Summary.vue'
import MyReading from './views/MyReading.vue'
import Me from './views/Me.vue'
import ImportSheet from './components/ImportSheet.vue'
import FilterRow from './components/FilterRow.vue'
import BookDetail from './views/BookDetail.vue'
import SearchPage from './views/SearchPage.vue'
import LoginScreen from './views/LoginScreen.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import { showInfo } from './ui/confirm'
import { allBooks, pendingCounts, saveBook, allPurged, getServerIds, compareRecency } from './db'
import brandLogo from './assets/logo-shijuan.png'
import { bootstrap, syncNow } from './sync'
import { api, getBase, getToken, getAuthUser, setAuth, clearAuth, getRemember, saveRemember, clearRemember } from './api'
import { checkUpdate, downloadAndInstall, ignoreVersion } from './updater'
import { haptic } from './haptics'
import { theme, toggleTheme } from './theme'
import { queueProgress, flushProgress } from './progress'
import { effectiveStatus, statusForProgress } from './bookState'
import { toastText, hideToast } from './ui/toast'

// 阅读器按需加载，避免 epub/pdf 解析库拖慢启动
const Reader = defineAsyncComponent(() => import('./reader/Reader.vue'))

const active = ref('ebook')
const books = ref([])
const showImport = ref(false)
const importMode = ref('menu')
const selected = ref(null)
const readerBook = ref(null)
const readerRef = ref(null)
const status = ref('')
const updateInfo = ref(null)
const updating = ref(false)
const updateMsg = ref('')

const online = ref(false)
const authed = ref(!!getToken())
const currentUser = ref(getAuthUser())
const isAdminUser = computed(() => currentUser.value?.role === 'admin')
const syncing = ref(false)
const refreshing = ref(false)
const pendingLeft = ref(0)
const lastSyncLocal = ref('')
const serverTotal = ref(null)

const searchOpen = ref(false)
// 汇总 / 我的页的搜索：整页搜索，跨电子书和实体书
const searchPageOpen = ref(false)
const query = ref('')
const searchInput = ref(null)
const sortMode = ref('recent')
const filterStatus = ref('')
const filterTag = ref('')
/** 汇总页「书库体检」带过来的待补项：cover / isbn / file / author */
const filterNeed = ref('')
const NEED_LABEL = { cover: '待补封面', isbn: '待补 ISBN', file: '缺电子文件', author: '待补作者' }
const needLabel = computed(() => NEED_LABEL[filterNeed.value] || '')

const scroller = ref(null)
const navEl = ref(null)
let navObserver = null
const pullHeight = ref(0)
const pullReady = computed(() => pullHeight.value >= 58)

const allTabs = [
  {
    key: 'ebook',
    label: '电子书',
    icon: [
      'M4 19.5A2.5 2.5 0 0 1 6.5 17H20',
      'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'
    ],
    comp: Ebooks
  },
  {
    key: 'physical',
    label: '实体书',
    icon: ['M21 8.5 12 3 3 8.5l9 5.5 9-5.5Z', 'M3 8.5V17l9 5 9-5V8.5', 'M12 14v8'],
    comp: PhysicalBooks
  },
  {
    key: 'summary',
    label: '汇总',
    icon: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
    comp: Summary
  },
  {
    key: 'me',
    label: '我的',
    icon: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
    comp: Me
  }
]

// 普通用户不显示实体书：实体书只有管理员在电脑端管理，App 里对普通用户完全隐藏
const tabs = computed(() =>
  isAdminUser.value ? allTabs : allTabs.filter((t) => t.key !== 'physical')
)
const activeBooks = computed(() =>
  books.value.filter(
    (b) => !b.deleted && (isAdminUser.value || b.type !== 'physical')
  )
)
// 服务器「彻底删除」的书 id（墓碑）——软删标记 deleted 在 purge 后就不在了。
const purgedIds = ref([])
// 服务器当前有效书单 id 快照（null = 还没成功同步过，此时不判定，避免离线误伤）
const serverIds = ref(null)
// 本地仍留着、但服务器书单里已经没有的电子书：交给书架置顶显示「远程已删」角标。
// 以服务器书单对比为准（覆盖彻底删除、同名重导入旧书等所有情况）；墓碑作补充。
// 排除：待上传的新书（还没同步到服务器）、本机软删的书。
const deletedEbooks = computed(() => {
  const ids = serverIds.value
  return books.value.filter((b) => {
    if (b.type !== 'ebook' || b.deleted || b.pendingUpload) return false
    const id = String(b.id)
    if (ids && !ids.includes(id)) return true // 同步过、但服务器书单里没有
    return purgedIds.value.includes(id) // 墓碑补充（旧服务端/历史数据）
  })
})
const ebookCount = computed(() => activeBooks.value.filter((b) => b.type === 'ebook').length)
const physicalCount = computed(() => activeBooks.value.filter((b) => b.type === 'physical').length)
const totalCount = computed(() => activeBooks.value.length)
const currentTab = computed(() => tabs.value.find((t) => t.key === active.value) || tabs.value[0])
const isListTab = computed(() => active.value === 'ebook' || active.value === 'physical')
const apiHost = computed(() => {
  try {
    return new URL(getBase()).host
  } catch (e) {
    return '后端'
  }
})

const filteredBooks = computed(() => {
  let list = activeBooks.value
  if (isListTab.value) list = list.filter((b) => b.type === active.value)
  if (filterStatus.value) {
    list = list.filter((b) => (effectiveStatus(b) || '未标记') === filterStatus.value)
  }
  if (filterTag.value) {
    list = list.filter((b) => (b.tags || []).some((t) => String(t).trim() === filterTag.value))
  }
  if (filterNeed.value === 'cover') list = list.filter((b) => !b.cover_url)
  else if (filterNeed.value === 'isbn') list = list.filter((b) => !String(b.isbn || '').trim())
  else if (filterNeed.value === 'file') list = list.filter((b) => !String(b.filename || '').trim())
  else if (filterNeed.value === 'author') list = list.filter((b) => !String(b.author || '').trim())
  const q = query.value.trim().toLowerCase()
  if (q) {
    list = list.filter((b) =>
      // 文件名和年份也参与搜索：汇总页点「格式」「出版年代」要能筛出对应书目
      [b.title, b.author, b.publisher, b.isbn, b.filename, b.year, (b.tags || []).join(' ')]
        .some((v) => String(v || '').toLowerCase().includes(q))
    )
  }
  const sorted = [...list]
  if (sortMode.value === 'title') sorted.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'zh'))
  else if (sortMode.value === 'author') sorted.sort((a, b) => String(a.author || '').localeCompare(String(b.author || ''), 'zh'))
  else sorted.sort(compareRecency)
  return sorted
})

const tabBooks = computed(() =>
  isListTab.value ? activeBooks.value.filter((b) => b.type === active.value) : []
)

const filtering = computed(
  () => !!query.value.trim() || !!filterStatus.value || !!filterTag.value || !!filterNeed.value
)

const tabCount = computed(() => {
  if (active.value === 'summary') return activeBooks.value.length
  if (active.value === 'me') return 0
  return filteredBooks.value.length
})

const sectionEyebrow = computed(() => {
  if (active.value === 'summary') return isAdminUser.value ? '藏书数据' : '我的阅读'
  if (query.value.trim()) return '搜索结果'
  if (filterNeed.value) return '书库体检'
  if (filterStatus.value || filterTag.value) return '筛选结果'
  return '我的书架'
})

const updateNotes = computed(() => {
  const notes = updateInfo.value && updateInfo.value.notes
  return Array.isArray(notes) ? notes.join('，') : notes || '点击更新'
})

async function reload() {
  books.value = await allBooks()
  purgedIds.value = await allPurged()
  serverIds.value = await getServerIds()
  try {
    pendingLeft.value = (await pendingCounts()).changes
  } catch (e) {
    /* ignore */
  }
}

function openImport(mode = 'menu') {
  importMode.value = mode
  showImport.value = true
}

async function doSync(manual = true) {
  if (syncing.value) return
  syncing.value = true
  if (manual) status.value = '同步中…'
  try {
    // 不再每次同步前单独 ping：syncNow 本身就会访问后端，成功即在线，失败即离线，
    // 省掉一次多余的 health 请求。连接探测只在首页加载时随这次同步发生。
    const result = await syncNow()
    online.value = true
    lastSyncLocal.value = new Date().toISOString()
    pendingLeft.value = result.pending
    await reload()
    try {
      const s = await api.stats()
      serverTotal.value = s.total
    } catch (e) {
      /* 统计失败不影响同步结果 */
    }
    if (manual) status.value = result.pending ? `已同步，${result.pending} 项待上传` : '已与后端同步'
  } catch (e) {
    online.value = false
    if (manual) status.value = '离线，已使用本机缓存'
  } finally {
    syncing.value = false
    setTimeout(() => (status.value = ''), 2600)
  }
}

async function refresh() {
  if (refreshing.value) return
  refreshing.value = true
  haptic(8)
  const started = Date.now()
  try {
    await doSync(false)
    await reload()
  } finally {
    const wait = Math.max(0, 500 - (Date.now() - started))
    setTimeout(() => {
      refreshing.value = false
      pullHeight.value = 0
    }, wait)
  }
}

async function installUpdate() {
  if (!updateInfo.value || updating.value) return
  updating.value = true
  updateMsg.value = '正在下载安装包…'
  try {
    await downloadAndInstall(updateInfo.value)
    // 已经交给系统安装器了，横幅先收起来，别在装好之后还挂着「发现新版本」
    updateInfo.value = null
    updateMsg.value = '安装包已准备好，请按系统提示完成安装'
    setTimeout(() => (updateMsg.value = ''), 5000)
  } catch (e) {
    updateMsg.value = '更新失败：' + e.message
  } finally {
    updating.value = false
  }
}

/** 这次不想装：记住这个版本，启动时就不再重复提示；想装可以去「我的」里手动检查 */
function dismissUpdate() {
  if (updateInfo.value) ignoreVersion(updateInfo.value.version)
  updateInfo.value = null
}

function toggleSearch() {
  // 书架页保留原来的页内筛选；汇总 / 我的页没有书格，改成打开全库搜索页
  if (!isListTab.value) {
    searchOpen.value = false
    query.value = ''
    searchPageOpen.value = true
    return
  }
  searchOpen.value = !searchOpen.value
  if (searchOpen.value) {
    nextTick(() => searchInput.value && searchInput.value.focus())
  } else {
    query.value = ''
  }
}

function openBook(book) {
  selected.value = book
}

/** 切底栏：顺带收起书架页的页内搜索，免得上一个 Tab 的关键词带到下一个 Tab */
function switchTab(key) {
  active.value = key
  filterStatus.value = ''
  filterTag.value = ''
  filterNeed.value = ''
  searchOpen.value = false
  query.value = ''
}

/**
 * 汇总页点某一项统计：跳到对应的书架页并带上筛选条件。
 * 没指定类型时去书多的那一类，避免跳过去是空列表。
 */
function jumpToFilter(payload = {}) {
  const type = payload.type || (ebookCount.value >= physicalCount.value ? 'ebook' : 'physical')
  active.value = type === 'ebook' ? 'ebook' : 'physical'
  filterStatus.value = payload.status || ''
  filterTag.value = payload.tag || ''
  filterNeed.value = payload.need || ''
  query.value = payload.query || ''
  searchOpen.value = !!payload.query
  if (scroller.value) scroller.value.scrollTop = 0
}

/* ---------- 阅读器 ---------- */
let progressTimer = null
let progressPending = null
let readingTimer = null
let readingSeconds = 0

function flushReadingSeconds() {
  const secs = readingSeconds
  readingSeconds = 0
  if (secs <= 0 || !readerBook.value) return
  api.reading(readerBook.value.id, secs).catch(() => {})
}

function startReadingClock() {
  clearInterval(readingTimer)
  readingSeconds = 0
  readingTimer = setInterval(() => {
    if (!readerBook.value) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    readingSeconds += 1
    if (readingSeconds >= 30) flushReadingSeconds()
  }, 1000)
}

function openReader(book) {
  if (!book || !book.filename) {
    showInfo('这本书没有关联电子文件')
    return
  }
  haptic(8)
  // 深拷贝一份，避免把列表里的响应式对象带进阅读器后写库失败
  let plain
  try {
    plain = JSON.parse(JSON.stringify(book))
  } catch (e) {
    plain = { ...book }
  }
  readerBook.value = plain
  startReadingClock()
}

function onReaderProgress(p) {
  if (!readerBook.value) return
  // 阅读器有时只报位置、还没算出百分比（EPUB 定位表生成中）：沿用上一次的百分比，
  // 不要当成 0% 写回去，否则好不容易读到的进度会被清零
  const hasPct = !!(p && typeof p.pct === 'number' && isFinite(p.pct))
  const prevPct = Number(readerBook.value.progress || 0)
  const pct = hasPct ? Math.round(Math.min(1, Math.max(0, p.pct)) * 10000) / 100 : prevPct
  const prevStatus = String(readerBook.value.status || '').trim()
  // 读到有进度就补上「在读」，电脑端也能看到；读完记「已读」，手动标过的状态不动
  const nextStatus = statusForProgress(prevStatus, pct)
  const loc = p && p.loc ? p.loc : (readerBook.value.progress_location || null)
  const record = {
    ...readerBook.value,
    progress: pct,
    status: nextStatus,
    progress_at: new Date().toISOString(),
    progress_location: loc
  }
  // 状态跟着进度变了，要额外走一次书目同步，光推进度不会带上 status
  if (nextStatus !== prevStatus) record.statusTouched = true
  readerBook.value = record
  progressPending = record
  clearTimeout(progressTimer)
  progressTimer = setTimeout(() => {
    persistProgress()
  }, 1500)
}

async function persistProgress() {
  const record = progressPending
  progressPending = null
  if (!record) return
  // 展开 Proxy 后再落库：IndexedDB 的结构化克隆无法处理 Vue 响应式对象
  let plain
  try {
    plain = JSON.parse(JSON.stringify(record))
  } catch (e) {
    plain = { ...record }
  }
  const statusTouched = !!plain.statusTouched
  delete plain.statusTouched
  if (statusTouched) {
    // 这次要整条书目 upsert：推进时间戳让改动同步得出去，
    // 并去掉 series（本地可能是旧值，不能覆盖服务端归好的组）
    plain.updated_at = new Date().toISOString()
    delete plain.series
  }
  // 只有自动补状态那一次需要把整条书目排进同步队列，平时只推进度，避免频繁 upsert
  await saveBook(plain, statusTouched)
  queueProgress({ bookId: plain.id, percentage: plain.progress, location: plain.progress_location })
  flushProgress()
}

async function closeReader() {
  // 退出前先让阅读器把最后一段滚动/页码立刻交出来（它们的上报和落盘原本都有防抖，
  // 滑完马上返回时最后几百毫秒的位置会丢，下次进来就回到更早的位置）
  try {
    if (readerRef.value && readerRef.value.flush) readerRef.value.flush()
  } catch (e) {
    /* ignore */
  }
  clearInterval(readingTimer)
  flushReadingSeconds()
  clearTimeout(progressTimer)
  await persistProgress()
  readerBook.value = null
  await reload()
  doSync(false)
}

/** 切后台/被系统收走前先把当前位置落盘，别等防抖定时器 */
function flushReading() {
  if (!readerBook.value) return
  try {
    if (readerRef.value && readerRef.value.flush) readerRef.value.flush()
  } catch (e) {
    /* ignore */
  }
  clearTimeout(progressTimer)
  persistProgress()
}

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') flushReading()
}

/** 统一返回入口：原生返回键与边缘手势都走这里；返回 false 表示已在首页 */
function goBack() {
  if (readerBook.value) {
    closeReader()
    return true
  }
  if (showImport.value) {
    showImport.value = false
    return true
  }
  if (selected.value) {
    selected.value = null
    reload()
    return true
  }
  if (searchOpen.value) {
    query.value = ''
    searchOpen.value = false
    return true
  }
  if (searchPageOpen.value) {
    searchPageOpen.value = false
    return true
  }
  if (active.value !== 'ebook') {
    active.value = 'ebook'
    return true
  }
  return false
}

window.__handleBack = goBack

/* ---------- 下拉刷新 ---------- */
let pullStart = null

/**
 * 只有真正的滚动容器在顶部才允许下拉刷新。
 * 部分老 WebView 不支持 100dvh，页面高度退回自动后滚动会落到 document 上，
 * .content 的 scrollTop 永远是 0，读列表中间一拉就误触发刷新。
 */
function isAtTop(el) {
  if (!el || el.scrollTop > 0) return false
  const se = document.scrollingElement || document.documentElement
  return !se || se.scrollTop <= 0
}

/**
 * 从手指按到的元素一路往上查：任何一层能滚的容器只要不在顶部，就不算「在顶部」。
 * 手机上真正滚动的不一定是我们记的 main.content（老 WebView 可能整个页面在滚），
 * 只看 main.scrollTop 的话，列表已经滚到中间也会被当成在顶部、一下拉就刷新。
 */
function ancestorsAtTop(target) {
  let node = target
  while (node && node !== document.documentElement && node !== document.body) {
    if (node.nodeType === 1 && node.scrollTop > 0 && node.scrollHeight > node.clientHeight + 2) return false
    node = node.parentElement || node.parentNode || null
  }
  const se = document.scrollingElement || document.documentElement
  if (se && se.scrollTop > 0) return false
  if (document.body && document.body.scrollTop > 0) return false
  return true
}

function onTouchStart(e) {
  const el = scroller.value
  if (!el || refreshing.value || !isAtTop(el) || !ancestorsAtTop(e.target)) return
  if (!e.touches || e.touches.length !== 1) return
  pullStart = { y: e.touches[0].clientY, x: e.touches[0].clientX }
}

function onTouchMove(e) {
  if (!pullStart) return
  const el = scroller.value
  // 拖动过程中列表已经滚下去了（或页面本身在滚动）：交还给原生滚动，不再拦成刷新
  if (!el || el.scrollTop > 0 || !ancestorsAtTop(e.target)) {
    pullStart = null
    pullHeight.value = 0
    return
  }
  const dy = e.touches[0].clientY - pullStart.y
  const dx = Math.abs(e.touches[0].clientX - pullStart.x)
  if (dy <= 0 || dx > dy) {
    if (pullHeight.value) pullHeight.value = 0
    return
  }
  const dist = Math.min(92, dy * 0.52)
  pullHeight.value = dist
  if (dist > 4 && e.cancelable) e.preventDefault()
}

function onTouchEnd() {
  if (!pullStart) return
  const trigger = pullHeight.value >= 58
  pullStart = null
  if (trigger) {
    pullHeight.value = 46
    refresh()
  } else {
    pullHeight.value = 0
  }
}

/* ---------- 左边缘右滑返回 ---------- */
let edgeStart = null

function onEdgeStart(e) {
  if (e.touches.length !== 1) return
  if (!showImport.value && !selected.value && !searchPageOpen.value && active.value === 'ebook' && !searchOpen.value) return
  const t = e.touches[0]
  if (t.clientX > 28) return
  edgeStart = { x: t.clientX, y: t.clientY }
}

function onEdgeMove(e) {
  if (!edgeStart) return
  const t = e.touches[0]
  const dx = t.clientX - edgeStart.x
  const dy = Math.abs(t.clientY - edgeStart.y)
  if (dx > 70 && dy < 60) {
    edgeStart = null
    haptic(10)
    goBack()
  }
}

function onEdgeEnd() {
  edgeStart = null
}

/** 量出底部导航真实高度，内容留白跟着它走，不再固定 88px */
function measureNav() {
  if (!navEl.value) return
  const h = Math.ceil(navEl.value.getBoundingClientRect().height)
  if (h > 0) document.documentElement.style.setProperty('--navh', h + 'px')
}

/* ---------- 同步：只在首页加载时请求一次后端 ---------- */
onMounted(async () => {
  // 启动时自动登录：无令牌但保存了有效账号（15 天内）时用账号密码换取新令牌
  if (!authed.value) {
    const cred = getRemember()
    if (cred) {
      try {
        const res = await api.login(cred.username, cred.password)
        if (res && res.token && res.user) {
          setAuth(res.token, res.user)
          saveRemember(cred.username, cred.password)
          currentUser.value = res.user
          authed.value = true
        } else {
          clearRemember()
        }
      } catch (e) {
        // 账号密码错误（401）才清除记住信息；网络异常保留以便下次重试
        if (e && e.status === 401) clearRemember()
      }
    }
  }
  await bootstrap()
  await reload()
  // 连接探测 + 同步合并为首页加载时的这一次请求；不再定时轮询，也不随切后台/回前台重复请求。
  if (authed.value) doSync(false)
  else status.value = '请先登录账号'
  window.addEventListener('booklib-auth-expired', onAuthExpired)
  document.addEventListener('visibilitychange', onVisibilityChange)
  const info = await checkUpdate()
  if (info) updateInfo.value = info

  measureNav()
  if (navEl.value && window.ResizeObserver) {
    navObserver = new ResizeObserver(measureNav)
    navObserver.observe(navEl.value)
  } else {
    window.addEventListener('resize', measureNav)
  }

  const el = scroller.value
  if (el) {
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd)
    el.addEventListener('touchcancel', onTouchEnd)
  }
  document.addEventListener('touchstart', onEdgeStart, { passive: true })
  document.addEventListener('touchmove', onEdgeMove, { passive: true })
  document.addEventListener('touchend', onEdgeEnd)
})

function onAuthExpired() {
  authed.value = false
  currentUser.value = null
  online.value = false
}

function onLoginDone(user) {
  currentUser.value = user || getAuthUser()
  authed.value = true
  status.value = '登录成功，正在同步…'
  reload().then(() => doSync(false))
}

async function handleLogout() {
  await api.logout()
  clearAuth()
  clearRemember()
  authed.value = false
  currentUser.value = null
  online.value = false
}

onBeforeUnmount(() => {
  window.removeEventListener('booklib-auth-expired', onAuthExpired)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (navObserver) navObserver.disconnect()
  else window.removeEventListener('resize', measureNav)
  document.removeEventListener('touchstart', onEdgeStart)
  document.removeEventListener('touchmove', onEdgeMove)
  document.removeEventListener('touchend', onEdgeEnd)
})
</script>

<template>
  <div class="app">
    <LoginScreen v-if="!authed" @done="onLoginDone" />
    <header class="app-header">
      <div class="header-row">
        <div class="brand">
          <div class="brand-mark">
            <img :src="brandLogo" alt="拾卷" />
          </div>
          <div class="brand-text">
            <h1>拾卷</h1>
            <span class="brand-sub">{{ status || (syncing ? '正在同步…' : online ? '已连接后端' : '个人藏书 · 阅读管理') }}</span>
          </div>
        </div>
        <div class="header-actions">
          <button
            class="icon-btn"
            :aria-label="theme === 'night' ? '切换到日间' : '切换到夜间'"
            :title="theme === 'night' ? '日间模式' : '夜间模式'"
            @click="toggleTheme"
          >
            <svg v-if="theme === 'night'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
            </svg>
          </button>
          <button class="icon-btn" :class="{ 'is-active': searchOpen }" aria-label="搜索" title="搜索" @click="toggleSearch">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </button>
          <button class="icon-btn" :class="{ spin: syncing }" aria-label="同步" title="同步" @click="doSync(true)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20 11a8 8 0 0 0-14.9-4M4 4v5h5" />
              <path d="M4 13a8 8 0 0 0 14.9 4M20 20v-5h-5" />
            </svg>
          </button>
        </div>
      </div>

      <div class="stat-strip">
        <span class="conn" :class="{ on: online }"><i></i>{{ online ? '云端已连接' : '离线可用' }}</span>
        <span class="strip-divider"></span>
        <span class="strip-item">共 <b>{{ totalCount }}</b> 本</span>
        <span class="strip-item">电子 <b>{{ ebookCount }}</b></span>
        <span v-if="isAdminUser" class="strip-item">实体 <b>{{ physicalCount }}</b></span>
        <button v-if="pendingLeft" class="strip-link" @click="refresh">{{ pendingLeft }} 待同步</button>
        <button v-else-if="!online" class="strip-link" @click="doSync(true)">重试连接</button>
      </div>

      <div v-if="searchOpen" class="search-bar">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input ref="searchInput" v-model="query" type="search" placeholder="搜索书名、作者、ISBN 或标签" enterkeyhint="search" />
        <button v-if="query" class="search-clear" aria-label="清空" @click="query = ''">清空</button>
      </div>
    </header>

    <div v-if="isListTab && isAdminUser" class="action-bar">
      <button class="action-primary" @click="openImport('scan')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 8V5a2 2 0 0 1 2-2h3" />
          <path d="M16 3h3a2 2 0 0 1 2 2v3" />
          <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
          <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
          <path d="M8 9v6M11 9v6M14 9v6M16.5 9v6" />
        </svg>
        <span>扫码入库</span>
      </button>
      <button class="action-ghost" @click="openImport('file')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
        </svg>
        <span>导入文件</span>
      </button>
    </div>

    <div v-if="updateInfo" class="update-banner">
      <span>发现新版本 {{ updateInfo.version }}：{{ updateNotes }}</span>
      <button class="btn sm primary" :disabled="updating" @click="installUpdate">{{ updating ? '下载中…' : '更新' }}</button>
      <button class="update-close" :disabled="updating" aria-label="忽略这个版本" @click="dismissUpdate">×</button>
    </div>
    <div v-if="updateMsg" class="update-msg">{{ updateMsg }}</div>

    <main ref="scroller" class="content" :class="{ 'no-pad-top': active === 'me' }">
      <div class="ptr" :class="{ ready: pullReady, loading: refreshing, pulling: pullHeight > 0 && !refreshing }" :style="{ height: pullHeight + 'px' }">
        <span class="ptr-spinner"></span>
        <span class="ptr-text">{{ refreshing ? '正在刷新…' : pullReady ? '松开刷新' : '下拉刷新' }}</span>
      </div>

      <Me
        v-if="active === 'me'"
        :user="currentUser"
        :books="activeBooks"
        :online="online"
        :server-total="serverTotal"
        :last-sync="lastSyncLocal"
        :pending="pendingLeft"
        @sync="doSync(true)"
        @refresh="reload"
        @upgraded="updateInfo = null"
        @logout="handleLogout"
      />

      <template v-else>
        <div class="section-head">
          <div>
            <span class="eyebrow">{{ sectionEyebrow }}</span>
            <h2>{{ active === 'summary' ? (isAdminUser ? '藏书汇总' : '阅读记录') : currentTab.label }}</h2>
          </div>
          <div class="head-tools">
            <select v-if="isListTab && activeBooks.length > 1" v-model="sortMode" class="sort-select" aria-label="排序">
              <option value="recent">最近</option>
              <option value="title">书名</option>
              <option value="author">作者</option>
            </select>
            <span v-if="active !== 'summary'" class="count-pill">{{ tabCount }} 本</span>
          </div>
        </div>

        <FilterRow
          v-if="isListTab"
          :books="tabBooks"
          :status="filterStatus"
          :tag="filterTag"
          @update:status="filterStatus = $event"
          @update:tag="filterTag = $event"
        />

        <div v-if="filterNeed" class="need-banner">
          <span>只看「{{ needLabel }}」的书</span>
          <button @click="filterNeed = ''">清除</button>
        </div>

        <Ebooks
          v-if="active === 'ebook'"
          :books="filteredBooks"
          :deleted-books="deletedEbooks"
          :query="query"
          :filtering="filtering"
          @open="openBook"
          @read="openReader"
          @import="openImport"
          @changed="doSync(false)"
        />
        <PhysicalBooks
          v-else-if="active === 'physical'"
          :books="filteredBooks"
          :query="query"
          :filtering="filtering"
          @open="openBook"
          @import="openImport"
          @changed="doSync(false)"
        />
        <MyReading
          v-else-if="active === 'summary' && !isAdminUser"
          :books="activeBooks"
          @open="openBook"
        />
        <Summary
          v-else
          :books="activeBooks"
          :server-total="serverTotal"
          :online="online"
          @open="openBook"
          @filter="jumpToFilter"
        />
      </template>
    </main>

    <nav ref="navEl">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        :class="{ active: active === tab.key }"
        :aria-label="tab.label"
        :title="tab.label"
        @click="switchTab(tab.key)"
      >
        <span class="ico-wrap">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path v-for="(d, i) in tab.icon" :key="i" :d="d" />
          </svg>
        </span>
        <span>{{ tab.label }}</span>
      </button>
    </nav>

    <SearchPage
      v-if="searchPageOpen"
      :books="activeBooks"
      @close="searchPageOpen = false"
      @open="openBook"
    />

    <ImportSheet
      v-if="showImport"
      :mode="importMode"
      :books="books"
      @close="showImport = false"
      @imported="reload(); showImport = false; refresh()"
      @saved="reload(); refresh()"
    />
    <BookDetail
      v-if="selected"
      :book="selected"
      @close="selected = null; reload(); doSync(false)"
      @read="selected = null; openReader($event)"
      @updated="reload(); refresh()"
      @saved="reload(); refresh()"
    />

    <Reader v-if="readerBook" ref="readerRef" :book="readerBook" @close="closeReader" @progress="onReaderProgress" />

    <ConfirmDialog />

    <transition name="toast">
      <div v-if="toastText" class="top-toast" @click="hideToast">{{ toastText }}</div>
    </transition>
  </div>
</template>
