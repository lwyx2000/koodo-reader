<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ePub from 'epubjs'

const props = defineProps({
  buffer: { type: [ArrayBuffer, Object], required: true },
  settings: { type: Object, required: true },
  startLoc: { type: String, default: '' },
  /** 只有百分比没有 CFI 时（别的阅读器留下的记录），用它在定位表里反查位置 */
  startPct: { type: Number, default: 0 },
  /** 用来缓存定位表（book.id），避免每次打开都重新生成、进度一开始不准 */
  bookKey: { type: String, default: '' }
})
const emit = defineEmits(['progress', 'toc', 'toggle', 'ready', 'error', 'next', 'prev', 'select'])

const host = ref(null)
let book = null
let rendition = null
let observer = null
let destroyed = false

const THEME = {
  paper: { color: '#2f2a24', bg: '#f4efe4', link: '#9d5327' },
  sepia: { color: '#4a3b26', bg: '#efe2c9', link: '#8a5a12' },
  eye: { color: '#2b2a24', bg: '#e9f0e7', link: '#8a5a12' },
  night: { color: '#c9bfb0', bg: '#14120f', link: '#d99a63' }
}

// EPUB 的正文是 iframe 里的 HTML 文字，护眼/夜间靠上面的纸面色+文字色即可生效；
// 但书里的插图多是白底扫描图，和 PDF/漫画一样必须做像素级颜色映射才不会一片白/刺眼。
// iframe 是独立文档，引用不到父组件的 #rd-*-filter，所以这里把 feColorMatrix 内联成
// data-URI；关键坑：滤镜 URL 必须带 #filterid 片段标识，否则浏览器不作用（已实测）。
function svgMatrixFilter(values) {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg'><filter id='sj' color-interpolation-filters='sRGB'>" +
    "<feColorMatrix type='matrix' values='" + values + "'/></filter></svg>"
  return 'url("data:image/svg+xml;base64,' + btoa(svg) + '#sj")'
}
// 与 Reader.vue / PC 端完全相同的四套矩阵：护眼白->淡绿；夜间三档白->深底、墨->浅字
const IMG_FILTER = {
  eye: svgMatrixFilter('0.9137 0 0 0 0 0 0.9412 0 0 0 0 0 0.9059 0 0 0 0 0 1 0'),
  normal: svgMatrixFilter('-0.670 0 0 0 0.780 0 -0.678 0 0 0.800 0 0 -0.691 0 0.824 0 0 0 1 0'),
  soft: svgMatrixFilter('-0.6784 0 0 0 0.7098 0 -0.6392 0 0 0.6667 0 0 -0.5882 0 0.6118 0 0 0 1 0'),
  deep: svgMatrixFilter('-0.6157 0 0 0 0.6157 0 -0.5765 0 0 0.5765 0 0 -0.5216 0 0.5216 0 0 0 1 0')
}

// 夜间亮度档位：正文色、纸面色、插图滤镜一起变，和 reader.css 三档一一对应。
// 关键：iframe 自己要有实色背景，光靠父容器透出来在部分 WebView 上会露白。
const NIGHT_LEVELS = {
  normal: { color: '#c9bfb0', bg: '#14120f', link: '#d99a63', img: IMG_FILTER.normal },
  soft: { color: '#b5aa9c', bg: '#080706', link: '#c68a55', img: IMG_FILTER.soft },
  deep: { color: '#9d9385', bg: '#000000', link: '#b8804c', img: IMG_FILTER.deep }
}

function themeRules() {
  const isNight = props.settings.theme === 'night'
  const isEye = props.settings.theme === 'eye'
  const level = NIGHT_LEVELS[props.settings.nightLevel] || NIGHT_LEVELS.soft
  const t = isNight ? { ...THEME.night, ...level } : THEME[props.settings.theme] || THEME.paper
  // 插图做像素级映射：护眼白底->淡绿；夜间白底->深底、墨线->浅字；纸白/暖黄不动
  let imgFilter = {}
  if (isNight) imgFilter = { filter: level.img }
  else if (isEye) imgFilter = { filter: IMG_FILTER.eye }
  // 很多 EPUB 自带样式会给 p / div / h1 写死黑色（或白底），body 上的 color 只靠继承
  // 会被它们盖掉：夜间模式就变成黑字配深底，什么都看不见。这里给正文选择器统一加
  // !important，把书的硬编码颜色压回主题色；链接单独给强调色（写在后面，同优先级覆盖）。
  const ink = t.color + ' !important'
  const bg = t.bg + ' !important'
  return {
    html: { 'font-size': props.settings.fontSize + 'px', background: bg },
    body: {
      background: bg,
      color: ink,
      'font-family': '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Serif SC", serif',
      'line-height': String(props.settings.lineHeight),
      padding: '0 ' + props.settings.margin + 'px',
      'text-align': 'justify',
      'word-break': 'break-word',
      'overflow-wrap': 'break-word'
    },
    'body *': { color: ink },
    p: { margin: '0 0 0.85em' },
    'h1, h2, h3, h4': { 'line-height': '1.4', 'margin': '1.2em 0 0.6em' },
    img: { 'max-width': '100%', 'height': 'auto', ...imgFilter },
    'a, a:visited': { color: t.link + ' !important' },
    blockquote: { margin: '1em 0', 'padding-left': '1em', 'border-left': '3px solid ' + t.link + '55', opacity: '0.9' },
    '::selection': { background: t.link + '33' }
  }
}

/** 规则对象拼成样式表文本：直接写进章节 XHTML，第一次排版就是最终主题 */
function themeCss() {
  const rules = themeRules()
  let css = ''
  for (const sel in rules) {
    if (!Object.prototype.hasOwnProperty.call(rules, sel)) continue
    const decl = rules[sel]
    const body = Object.keys(decl).map((k) => k + ':' + decl[k]).join(';')
    css += sel + '{' + body + '}'
  }
  return css
}

function injectThemeStyle(doc) {
  if (!doc) return
  try {
    const css = themeCss()
    let el = null
    const styles = doc.getElementsByTagName('style')
    for (let i = 0; i < styles.length; i++) {
      if (styles[i].getAttribute('id') === 'rd-theme') {
        el = styles[i]
        break
      }
    }
    if (!el) {
      const head = doc.getElementsByTagName('head')[0] || doc.documentElement
      if (!head) return
      el = doc.createElement('style')
      el.setAttribute('type', 'text/css')
      el.setAttribute('id', 'rd-theme')
      head.appendChild(el)
    }
    if (el.textContent !== css) el.textContent = css
  } catch (e) {
    /* ignore */
  }
}

/**
 * 主题样式不再走 rendition.themes 的「排完版再插样式表」：
 * epub.js 拿到章节后先按书里自带样式排版一遍（layout.format -> contents.size 会强制
 * 整章首次布局），之后 hooks.content 才把主题样式插进去——样式失效，整章又重排一次。
 * 手机上一章加载卡顿里有一大部分是这第二次排版。改成在章节 XHTML 序列化前就把
 * <style id="rd-theme"> 写进 head，iframe 第一次布局就是最终样式，只排一次。
 */
function hookThemeBeforeLoad() {
  if (!book || !book.spine || !book.spine.hooks || !book.spine.hooks.content || book.__rdThemeHook) return
  book.__rdThemeHook = true
  book.spine.hooks.content.register((doc) => injectThemeStyle(doc))
  // 章节解析完、进 iframe 排版前就把插图该占的格子写好（见 reserveImageSizes），
  // 这样第一次排版就是最终版面，后面图片解码完也不再伸缩。
  book.spine.hooks.content.register((doc, section) => reserveImageSizes(doc, section))
}

/** 改字号/行距/边距/主题：刷新已显示章节；还没显示（已回收）的章节同步更新缓存的 XHTML 文档 */
function applyTheme() {
  if (!rendition) return
  try {
    for (const c of rendition.getContents()) injectThemeStyle(c && c.document)
  } catch (e) {
    /* ignore */
  }
  try {
    const items = (book && book.spine && book.spine.spineItems) || []
    for (const s of items) {
      if (s && s.document && s.document !== document) injectThemeStyle(s.document)
    }
  } catch (e) {
    /* ignore */
  }
}

/* ---------- 插图尺寸预判：第一次排版就把插图位置占好 ----------
   EPUB 里的 <img> 基本不写宽高，正文宽度 100% 也只有图片自己解码完才知道占多高。
   于是每次滑到新章节、或本章里有插图还没解码完时，图片先按 0 高排版，加载完
   一下把整章撑高几百像素——正在读的正文被整体推下去，看起来就是「下滑时页面
   刷新了一下」，有时还跳过中间插图直接看到后面的文字。位置补偿（watchGrowth）
   只能在事后把滚动条拉回来，做不到完全不闪。
   这里改成在章节解析后、进 iframe 排版前，从书里图片的文件头读出像素宽高，按
   正文可见宽度算出显示尺寸直接写进内联 style——区块大小第一次排版就定死，图片
   解码前后完全一致，章节滚到眼前时早已是按最终版面排好的。 */
const imgDimCache = new Map()

/** 从图片文件头读像素宽高：PNG / GIF / BMP / WebP / JPEG，不整张解码 */
function readImageSize(buf) {
  if (!buf) return null
  const u = new Uint8Array(buf)
  const dv = new DataView(buf)
  try {
    // PNG: 8 字节签名 + IHDR
    if (u.length > 24 && u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47) {
      return { w: dv.getUint32(16), h: dv.getUint32(20) }
    }
    // GIF: 逻辑屏幕宽高在 6..9
    if (u.length > 10 && u[0] === 0x47 && u[1] === 0x49 && u[2] === 0x46) {
      return { w: u[6] | (u[7] << 8), h: u[8] | (u[9] << 8) }
    }
    // BMP: BITMAPINFOHEADER
    if (u.length > 26 && u[0] === 0x42 && u[1] === 0x4d) {
      return { w: dv.getInt32(18, true), h: Math.abs(dv.getInt32(22, true)) }
    }
    // WebP: RIFF....WEBP + VP8 / VP8L / VP8X
    if (u.length > 30 && u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46 && u[8] === 0x57 && u[9] === 0x45 && u[10] === 0x42 && u[11] === 0x50) {
      const fmt = String.fromCharCode(u[12], u[13], u[14], u[15])
      if (fmt === 'VP8 ') return { w: dv.getUint16(26, true) & 0x3fff, h: dv.getUint16(28, true) & 0x3fff }
      if (fmt === 'VP8L') {
        const b = dv.getUint32(21, true)
        return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }
      }
      if (fmt === 'VP8X') {
        return { w: (u[24] | (u[25] << 8) | (u[26] << 16)) + 1, h: (u[27] | (u[28] << 8) | (u[29] << 16)) + 1 }
      }
    }
    // JPEG: 逐段找 SOFn（跳过 EXIF/ICC 等段）
    if (u.length > 4 && u[0] === 0xff && u[1] === 0xd8) {
      let i = 2
      while (i + 9 < u.length) {
        if (u[i] !== 0xff) { i++; continue }
        const m = u[i + 1]
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
        const len = (u[i + 2] << 8) | u[i + 3]
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          return { w: (u[i + 7] << 8) | u[i + 8], h: (u[i + 5] << 8) | u[i + 6] }
        }
        if (len < 2) break
        i += 2 + len
      }
    }
  } catch (e) {
    /* 头解析失败就当未知尺寸 */
  }
  return null
}

/** 取一张图（blob 地址）的像素宽高，结果缓存；失败/超时给 null 退回旧逻辑 */
function imgDims(url) {
  if (imgDimCache.has(url)) return Promise.resolve(imgDimCache.get(url))
  return new Promise((resolve) => {
    let done = false
    const finish = (v) => {
      if (done) return
      done = true
      imgDimCache.set(url, v)
      resolve(v)
    }
    try {
      const xhr = new XMLHttpRequest()
      xhr.open('GET', url, true)
      xhr.responseType = 'arraybuffer'
      xhr.onload = () => finish(readImageSize(xhr.response))
      xhr.onerror = () => finish(null)
      xhr.send()
      setTimeout(() => {
        try { if (!done) xhr.abort() } catch (e) { /* ignore */ }
        finish(null)
      }, 1800)
    } catch (e) {
      finish(null)
    }
  })
}

/** 正文可见宽度：与 epub.js contents.size 一致——容器宽，body 左右各留 宽/12 */
function textBoxWidth() {
  const w = host.value && host.value.clientWidth ? host.value.clientWidth : window.innerWidth || 0
  return w > 0 ? (w * 5) / 6 : 0
}

/** 把 img 框成「按正文宽度缩放后的实际尺寸」，保留书里原有内联样式里其它声明 */
function setImgBox(img, d, textW) {
  if (!d || !(d.w > 0) || !(d.h > 0) || !(textW > 0)) return
  const w = Math.min(d.w, textW)
  const h = Math.round((w * d.h) / d.w)
  let keep = (img.getAttribute('style') || '').replace(/(^|;)\s*(width|height)\s*:[^;]*/gi, '')
  keep = keep.replace(/^;+|;+$/g, '').trim()
  img.setAttribute('style', (keep ? keep.replace(/;$/, '') + ';' : '') + 'width:' + Math.round(w * 100) / 100 + 'px;height:' + h + 'px')
}

/** 给章节文档里的每张插图定好尺寸；onlyCached=true 时只用已量过的图（同步改样式） */
function sizeImagesInDoc(doc, section, textW, onlyCached) {
  const res = book && book.resources
  if (!doc || !section || !res || !res.replacementUrls || !res.replacementUrls.length || !(textW > 0)) return null
  let rel
  try {
    // 和 epub.js 把正文里的图片地址换成 blob 用的是同一套相对路径，按下标能对上
    rel = res.relativeTo(section.url)
  } catch (e) {
    return null
  }
  let imgs
  try {
    imgs = doc.getElementsByTagName('img')
  } catch (e) {
    return null
  }
  const jobs = []
  for (let i = 0; i < imgs.length; i++) {
    const img = imgs[i]
    let src = ''
    try { src = img.getAttribute('src') || '' } catch (e) { src = '' }
    if (!src) continue
    const idx = rel.indexOf(src)
    if (idx < 0) continue
    const url = res.replacementUrls[idx]
    if (!url || typeof url !== 'string') continue
    if (imgDimCache.has(url)) {
      setImgBox(img, imgDimCache.get(url), textW)
    } else if (!onlyCached) {
      jobs.push(imgDims(url).then((d) => { if (d) setImgBox(img, d, textW) }))
    }
  }
  return jobs
}

/** 章节点进 iframe 之前调用（hook 返回 Promise，epub.js 会等它再序列化/排版） */
function reserveImageSizes(doc, section) {
  try {
    const jobs = sizeImagesInDoc(doc, section, textBoxWidth(), false)
    if (jobs && jobs.length) return Promise.all(jobs)
  } catch (e) {
    /* ignore */
  }
  return undefined
}

/** 旋转屏幕/改窗口宽度后，缓存的章节文档也要按新宽度更新插图尺寸，否则会变形 */
function restyleCachedImageSizes() {
  const textW = textBoxWidth()
  if (!(textW > 0)) return
  for (const s of spineItems()) {
    if (!s || !s.document) continue
    try {
      sizeImagesInDoc(s.document, s, textW, true)
    } catch (e) {
      /* ignore */
    }
  }
}

function flattenToc(items, depth = 0, out = []) {
  for (const it of items || []) {
    if (it.label) out.push({ label: it.label.trim(), href: it.href, depth })
    if (it.subitems && it.subitems.length) flattenToc(it.subitems, depth + 1, out)
  }
  return out
}

/**
 * 连续滚动模式下「翻一屏」：优先滚当前容器，滚到头才切到上/下一章。
 * 这样向下滑能连续读，左右滑和底部按钮是「上一页/下一页」而不是跳章。
 */
function pageBy(dir, instant = false) {
  if (!rendition) return
  const el = rendition.manager && rendition.manager.container
  if (el && el.scrollHeight > el.clientHeight + 4) {
    const max = el.scrollHeight - el.clientHeight
    const before = el.scrollTop
    const atEnd = dir > 0 && before >= max - 2
    const atStart = dir < 0 && before <= 2
    if (!atEnd && !atStart) {
      const step = dir * Math.max(120, el.clientHeight * 0.9)
      // 淡入淡出翻页时用瞬时滚动：遮罩盖住后才跳位置，不能再叠一段平滑滚动
      if (instant) {
        setScrollTop(el, before + step)
      } else {
        try {
          el.scrollBy({ top: step, behavior: 'smooth' })
        } catch (e) {
          setScrollTop(el, before + step)
        }
      }
      return
    }
  }
  if (dir > 0) return rendition.next()
  return rendition.prev()
}

/* ---------- 定位表缓存：记住每本书的字符位置，进度条不再按章估算 ---------- */
const LOC_PREFIX = 'booklib.loc.'

/**
 * 连续滚动模式下 display(href) 只把章节插进列表，滚动位置仍停在顶部，
 * 所以等布局稳一点后，按目标章节的 view 再对一次 scrollTop，续读才落得准。
 */
// 用户一旦开始滑动，后台的定位校准就不能再抢滚动条，否则会出现
// 「先看到下面的内容，又被拉回上面」的跳动。
let userInteracted = false
// 选词菜单是浮在正文上的，正文一滚它就贴不住文字了：记住弹出时的滚动位置，滚开就收起
let selOpen = false
let selTop = 0

/* ---------- 滚动位置守卫 ----------
   真机上偶尔会出现「手没动，位置自己往回跑一大截」：epub.js 在插入/回收章节时
   按自己估算的高度补偿 scrollTop，碰上图片、字体晚到位就算错。这里记住最近的
   位置，在没有触摸输入的情况下发现明显倒退就把位置还原。
   所有我们自己改位置的地方都走 setScrollTop()，免得被自己的守卫拦下来。 */
let lastTouchAt = 0
let guardTop = 0
let guardUntil = 0
let guardBusy = false
let displaying = false

function noteTouch() {
  lastTouchAt = Date.now()
}

function setScrollTop(c, v) {
  if (!c) return
  const max = Math.max(0, c.scrollHeight - c.clientHeight)
  const next = Math.min(max, Math.max(0, v))
  guardUntil = Date.now() + 400
  c.scrollTop = next
  guardTop = c.scrollTop
}

function guardScroll(c) {
  if (!c || guardBusy) return
  const top = c.scrollTop
  // 主动跳章（目录/进度条/上下章）期间位置本来就该大改，不要拦
  if (displaying) {
    guardTop = top
    return
  }
  const now = Date.now()
  // 自己刚改过、或者手还在屏幕上（含刚抬手），都算正常滚动
  if (now < guardUntil || now - lastTouchAt < 700) {
    guardTop = top
    return
  }
  if (top < guardTop - 140) {
    guardBusy = true
    c.scrollTop = guardTop
    requestAnimationFrame(() => {
      guardBusy = false
    })
    return
  }
  guardTop = top
}

/**
 * 关掉 epub.js 的 trim。
 * 它滚动时会删掉上方章节，再按自己估算的章节高度补偿 scrollTop；图片、字体
 * 晚到位让实际高度变了以后，这个补偿就算错，正文会突然往回跳一大截
 * （就是「先看到下面的内容，上面的内容又滑下来」）。保留占位不删即可：
 * iframe 仍会被回收，只留一个等高的 div，内存不受影响，位置也不会再被改。
 * 注意必须等 manager 建好（display 之后）才能覆盖。
 */
function disableTrim() {
  const m = rendition && rendition.manager
  if (!m || typeof m.trim !== 'function' || m.__rdNoTrim) return
  m.__rdNoTrim = true
  m.trim = () => Promise.resolve()
}

/**
 * epub.js 每次 currentLocation() 都会先 updateLayout()，把每个已加载章节的
 * iframe 重新 format（重设 body 宽度/padding/viewport）并 expand 一次：
 * 滚动停下后它自己上报位置会触发一次，我们算进度又会额外触发两次。
 * 手机上一次松手就会看到正文整体重排、位置上下跳——像「刷新了一下」。
 * 尺寸变化已经由 ResizeObserver -> rendition.resize() 显式处理，
 * 这里让 currentLocation 只做只读的位置计算，不再动版面。
 */
function lightenLocate() {
  const m = rendition && rendition.manager
  if (!m || m.__rdLightLocate) return
  m.__rdLightLocate = true
  m.currentLocation = function () {
    this.location = this.isPaginated && this.settings.axis === 'horizontal'
      ? this.paginatedLocation()
      : this.scrolledLocation()
    return this.location
  }
}

/**
 * 连续滚动的预加载/保活范围：epub.js 默认 offset=500，只有滚到离已加载内容边界不足
 * 半屏时才新建上/下一章 iframe，而新建一章要整章解析+排版（几百毫秒），期间容器高度
 * 不涨——手指正好滑到边界就会「撞墙」停住，等下一章出来再继续；滚过去一点又把上一章
 * 回收掉，滑回来还得整章重渲染。这里按屏高提前 2.5 屏开始备好上/下一章，同样距离
 * 之外才回收，读起来像 PDF 那样前后页都已就绪。
 */
function tuneContinuous() {
  const m = rendition && rendition.manager
  if (!m || !m.settings) return
  const box = (m._bounds && m._bounds.height) || window.innerHeight || 600
  const offset = Math.max(900, Math.round(box * 2.5))
  m.settings.offset = offset
  m.settings.offsetDelta = Math.round(offset / 2)
  // epub.js 的 update() 把「回收不显示的章节」交给队列，而队列每帧只跑一个任务；
  // 滑动时每次停顿都会排一批 destroy 任务，等它们慢慢执行时人早已滑到上面去了，
  // 结果刚显示好的章节又被前面排下的销毁任务干掉、下一轮再重新渲染整章（往回翻时
  // 反复重排、卡顿就是这么来的）。这里自己维护可见性：显示同步做，回收只等滚动停下
  // 之后再做，队列里不再堆无意义的销毁任务。
  if (!m.__rdUpdate) {
    m.__rdUpdate = true
    m.update = function (_offset) {
      const container = this.bounds()
      const views = this.views.all()
      const off = typeof _offset !== 'undefined' ? _offset : (this.settings.offset || 0)
      const idle = Date.now() - lastScrollAt > 260
      const pending = []
      let skipped = false
      for (let i = 0; i < views.length; i++) {
        const view = views[i]
        const visible = this.isVisible(view, off, off, container)
        if (visible) {
          if (!view.displayed) {
            const p = view.display(this.request)
            pending.push(
              Promise.resolve(p).then(
                () => { view.show() },
                () => { try { view.hide() } catch (e) {} }
              )
            )
          } else {
            view.show()
          }
        } else if (view.displayed) {
          if (idle) view.destroy()
          else skipped = true
        }
      }
      // 滚动中先不回收，等手指彻底停下来再清一次，内存不会随阅读章节无限涨
      if (skipped && !this.__rdCleanup) {
        this.__rdCleanup = setTimeout(() => {
          this.__rdCleanup = null
          try {
            this.update()
          } catch (e) {
            /* ignore */
          }
        }, 450)
      }
      return pending.length ? Promise.all(pending) : Promise.resolve()
    }
  }
  const views = m.views && typeof m.views.all === 'function' ? m.views.all() : []
  const proto = views[0] && Object.getPrototypeOf(views[0])
  if (!proto || proto.__rdLightShow) return
  proto.__rdLightShow = true
  // epub.js 的 display() 没有防重入：滚动停顿触发的 update() 看到 view.displayed 还是 false，
  // 会对着同一个正在解析/排版的 view 反复调 display() -> render()，同一章 srcdoc 被重设、
  // 重新解析好几遍（往回翻时尤其明显）。这里把进行中的那次 display 复用到结束。
  if (typeof proto.display === 'function' && !proto.__rdDisplayOnce) {
    proto.__rdDisplayOnce = true
    const origDisplay = proto.display
    proto.display = function (request) {
      if (this.displayed) return Promise.resolve(this)
      if (this.__rdDisplaying) return this.__rdDisplaying
      const p = origDisplay.call(this, request)
      this.__rdDisplaying = p
      const clear = () => {
        if (this.__rdDisplaying === p) this.__rdDisplaying = null
      }
      if (p && typeof p.then === 'function') p.then(clear, clear)
      return p
    }
  }
  // epub.js 每次滚动停顿后的 update() 都会给每个可见 view 调 show()，里面用读写
  // iframe.offsetWidth + 临时 translateZ(0) 来「提醒 Safari 重绘」，在安卓 WebView 上
  // 变成每次停顿都强制同步布局一遍。这里只切可见性，已可见时什么都不做。
  proto.show = function () {
    if (this.element.style.visibility === 'visible') return
    this.element.style.visibility = 'visible'
    if (this.iframe) this.iframe.style.visibility = 'visible'
  }
  proto.hide = function () {
    this.element.style.visibility = 'hidden'
    if (this.iframe) this.iframe.style.visibility = 'hidden'
    this.stopExpanding = true
  }
}

/**
 * 连续快速滑动时 epub.js 的 scrolled() 是 30ms 防抖，滑动过程中一直不触发 check()，
 * 要等手停下来才开始加载下一章。这里滚动中一旦进入预载范围就主动排一次 check()，
 * 让下一章在手指还没滑到边界时就开始准备。
 */
let lastFillAsk = 0
function nudgeFill(c) {
  const m = rendition && rendition.manager
  if (!m || !c || displaying || destroyed) return
  const now = Date.now()
  if (now - lastFillAsk < 140) return
  const off = m.settings.offset || 500
  // 正常情况下 epub.js 在滑动停顿 30ms 后自己会 check()（那时手指已经离开，预载不打断手势）；
  // 这里只兜底「一次长惯性滑动直接快撞到边界」的紧急情况，阈值收窄到不足一屏
  const edge = Math.min(off, Math.max(360, Math.round(c.clientHeight * 0.75)))
  const nearEnd = c.scrollHeight - c.scrollTop - c.clientHeight < edge
  const nearStart = c.scrollTop < edge
  if (!nearEnd && !nearStart) return
  try {
    // 正在渲染刚追加/前插的章节时不要重复触发，等它排完滚一遍自然会再进来
    if (nearEnd) {
      const last = m.views.last()
      if (!last || !last.displayed) return
    }
    if (nearStart) {
      const first = m.views.first()
      if (!first || !first.displayed) return
    }
    lastFillAsk = now
    m.q.enqueue(() => m.check())
  } catch (e) {
    /* ignore */
  }
}

/** 跳章统一入口：期间关掉位置守卫，落位后再交还 */
async function displayAt(target) {
  if (!rendition) return
  displaying = true
  try {
    await rendition.display(target)
    disableTrim()
    lightenLocate()
    tuneContinuous()
  } finally {
    setTimeout(() => {
      displaying = false
      const c = scroller()
      if (c) guardTop = c.scrollTop
    }, 700)
  }
}

/**
 * 续读对位：display(cfi) 在连续滚动里只保证把那章加进来，落点要等章节排版、
 * 高度稳定后再按目标 CFI 对一次。老设备上首屏排版慢，单次 260ms 经常还没量到
 * 就跳过（或被插入的上一章顶走），所以在用户动手之前多对几次，直到位置稳住。
 */
let alignTimer = 0
function scheduleAlign(target) {
  clearTimeout(alignTimer)
  if (!target) return
  let tries = 0
  const step = () => {
    if (destroyed || userInteracted || !target) return
    alignToTarget(target)
    tries += 1
    if (tries < 6) alignTimer = setTimeout(step, tries === 1 ? 420 : 620)
  }
  alignTimer = setTimeout(step, 200)
}

function alignToTarget(target) {
  if (userInteracted || !target || !book || !rendition) return
  const section = book.spine.get(target)
  const m = rendition.manager
  if (!section || !m || !m.container) return
  const views = m.views && m.views.all ? m.views.all() : []
  const view = views.find((v) => v && v.section && v.section.index === section.index)
  let top = view && view.element ? view.element.offsetTop : NaN
  // CFI 能精确到章内某一段，用它算段落相对章节顶部的距离。
  // 注意 book.getRange() 是异步的（返回 Promise），以前直接取 startContainer 永远是空，
  // 章内偏移从没生效，续读只能落到章节开头；这里和 epub.js 自己一样直接量 iframe 内的位置。
  if (isFinite(top) && String(target).startsWith('epubcfi(') && view && view.contents) {
    try {
      const pos = view.locationOf(target)
      if (pos && isFinite(pos.top)) {
        const within = Math.max(0, pos.top)
        if (within > 0) top += within
      }
    } catch (e) {
      /* CFI 失效就停在章节开头 */
    }
  }
  if (isFinite(top) && top >= 0 && Math.abs(m.container.scrollTop - top) > 4) {
    setScrollTop(m.container, top)
  }
  setTimeout(() => {
    try {
      const cur = rendition && rendition.currentLocation()
      if (cur && !destroyed) {
        lastProgressAt = 0
        emitProgress(cur)
      }
    } catch (e) {
      /* ignore */
    }
  }, 90)
}

function loadCachedLocations() {
  if (!props.bookKey || !book) return false
  try {
    const raw = localStorage.getItem(LOC_PREFIX + props.bookKey)
    if (!raw) return false
    book.locations.load(raw)
    return book.locations.length() > 0
  } catch (e) {
    return false
  }
}

function saveLocations() {
  if (!props.bookKey || !book) return
  try {
    const json = book.locations.save()
    // localStorage 只有 5MB 左右，超大书放弃缓存，下次重新生成
    if (json && json.length < 3.5 * 1024 * 1024) {
      localStorage.setItem(LOC_PREFIX + props.bookKey, json)
    }
  } catch (e) {
    /* 存不下不影响阅读 */
  }
}

/* ---------- 滚动位置锚定 ----------
   epub.js 只在「把上一章插到正文前面」时补偿 scrollTop；章节里的图片加载完成、
   字体晚到位导致 iframe 变高时，它只改高度、不补偿滚动位置，正在读的内容就被
   顶下去，看起来就是「先看到下面的内容，然后上面的内容又滑下来」。真机上图片
   解码慢、字体加载晚，所以只有手机会偶发，桌面几乎看不到。
   这里用 ResizeObserver 盯每章的真实高度变化，自己把位置补回来。 */
function scroller() {
  const m = rendition && rendition.manager
  return (m && m.container) || null
}

function watchGrowth(contents) {
  let doc
  try {
    doc = contents.document
  } catch (e) {
    return
  }
  if (!doc || doc.__rdGrow) return
  const win = doc.defaultView
  const fe = win && win.frameElement
  if (!fe || typeof ResizeObserver === 'undefined') return
  doc.__rdGrow = true

  // 记下每张图当前高度，才能分辨「是哪张图变高了」
  const imgH = new Map()
  const snapImgs = () => {
    for (const img of doc.querySelectorAll('img')) imgH.set(img, img.getBoundingClientRect().height)
  }
  snapImgs()
  let docH = doc.documentElement.scrollHeight

  const ro = new ResizeObserver(() => {
    const c = scroller()
    if (destroyed || !c) return
    // 这一章在滚动容器里的绝对顶部。
    // 注意坐标要减掉滚动容器自己的 top：阅读区上面还有工具栏（宿主容器不是从屏幕 0 开始），
    // 不减的话会多算一个工具栏高度，靠近视口顶边、还没滚出去的插图也会被当成「在上方」补位。
    const base = fe.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop
    let push = 0

    for (const img of doc.querySelectorAll('img')) {
      const h = img.getBoundingClientRect().height
      const prev = imgH.get(img)
      if (prev === undefined) {
        imgH.set(img, h)
        continue
      }
      if (h - prev > 0.5) {
        const top = base + img.getBoundingClientRect().top
        // 整张图在视口上方（下缘严格在视口顶之上）时，它变高才会把正在读的内容往下顶；
        // 停在书最开头（scrollTop=0）时封面图本来就是第一屏内容，不能把它顶出去
        if (top + prev <= c.scrollTop - 2) push += h - prev
      }
      imgH.set(img, h)
    }

    const h2 = doc.documentElement.scrollHeight
    const dDoc = h2 - docH
    docH = h2
    // 没有图片参与（字体/样式）且整章都在视口上方时，按章节增量补
    if (push <= 0 && dDoc > 0.5 && base + (h2 - dDoc) <= c.scrollTop - 2) push = dDoc

    if (push > 0.5) setScrollTop(c, c.scrollTop + push)
  })
  ro.observe(doc.documentElement)
  doc.__rdRO = ro
}

function bindTaps(contents) {
  let doc
  try {
    doc = contents.document
  } catch (e) {
    return
  }
  if (!doc || doc.__rdBound) return
  doc.__rdBound = true
  watchGrowth(contents)
  let x0 = 0
  let y0 = 0
  let moved = false
  let suppressClick = false
  doc.addEventListener(
    'touchstart',
    (e) => {
      userInteracted = true
      noteTouch()
      const t = e.changedTouches[0]
      x0 = t.clientX
      y0 = t.clientY
      moved = false
      suppressClick = false
    },
    { passive: true }
  )
  doc.addEventListener(
    'touchmove',
    (e) => {
      moved = true
      noteTouch()
      const t = e.touches && e.touches[0]
      if (!t) return
      const dx = t.clientX - x0
      const dy = t.clientY - y0
      // 认成横向滑动后立刻锁住纵向滚动：否则斜着划一下，正文会先被带着
      // 上下挪一段（看着像「下滑」），等松手才淡入淡出翻页。
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) e.preventDefault()
    },
    { passive: false }
  )
  doc.addEventListener(
    'touchend',
    (e) => {
      if (!moved) return
      const t = e.changedTouches[0]
      const dx = t.clientX - x0
      const dy = t.clientY - y0
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        suppressClick = true
        setTimeout(() => { suppressClick = false }, 400)
        // 交给父组件统一做淡入淡出翻页，不再在这里直接滚动
        emit(dx < 0 ? 'next' : 'prev')
      }
    },
    { passive: true }
  )
  // 左右翻页只认滑动，点击统一只切工具栏；滑动后浏览器补发的 click 要吞掉，
  // 否则滑一下会顺手把工具栏也切出来。
  doc.addEventListener('click', (e) => {
    if (suppressClick) {
      suppressClick = false
      return
    }
    const tag = (e.target && e.target.tagName) || ''
    if (tag === 'A') return
    // 选中文字时不要顺手把工具栏切出来
    try {
      const sel = doc.getSelection()
      if (sel && String(sel).trim()) return
    } catch (e) { /* ignore */ }
    emit('toggle')
  })

  /* ---------- 选词：长按/拖选后把文字和位置交给父层弹菜单 ---------- */
  let selTimer = 0
  doc.addEventListener(
    'selectionchange',
    () => {
      clearTimeout(selTimer)
      selTimer = setTimeout(() => {
        let sel
        try {
          sel = doc.getSelection()
        } catch (e) {
          return
        }
        const text = sel ? String(sel).trim() : ''
        if (!text || suppressClick) {
          selOpen = false
          emit('select', null)
          return
        }
        try {
          const range = sel.rangeCount ? sel.getRangeAt(0) : null
          if (!range || range.collapsed) return
          const r = range.getBoundingClientRect()
          if (!r.width && !r.height) return
          // iframe 内的坐标要加上它在本页的位置，菜单才能贴在文字上
          const frame = doc.defaultView && doc.defaultView.frameElement
          const fr = frame ? frame.getBoundingClientRect() : { left: 0, top: 0 }
          selOpen = true
          const c = scroller()
          selTop = c ? c.scrollTop : 0
          emit('select', {
            text: text.slice(0, 4000),
            x: Math.max(60, Math.min(fr.left + r.left + r.width / 2, window.innerWidth - 60)),
            y: Math.max(56, fr.top + r.top)
          })
        } catch (e) {
          selOpen = false
          emit('select', null)
        }
      }, 140)
    },
    { passive: true }
  )
}

function spineItems() {
  return (book && book.spine && book.spine.spineItems) || []
}

/**
 * 进度百分比统一用 epub.js 的定位表（全书字符位置）来算。
 * 连续滚动容器的 scrollHeight 只包含当前已加载的几章：刚打开时只有前几章，
 * 拿它当分母会把「才翻到目录」算成 5%、章节中间算成 50%，等后面章节加载进来又往回掉。
 * 定位表生成完成前（total 还是 0 / 还在追加）百分比先不报，等生成完再校准成真实位置。
 */
function locationPercent(loc) {
  try {
    const cur = loc || (rendition && rendition.location)
    const start = cur && cur.start
    if (!start || !start.cfi || !book || !book.locations) return null
    const locs = book.locations
    if (!(locs.total > 0) || !locs.length || !locs.length()) return null
    const p = locs.percentageFromCfi(start.cfi)
    if (typeof p === 'number' && isFinite(p)) return Math.min(1, Math.max(0, p))
  } catch (e) {
    /* 定位表不可用时先不上报百分比 */
  }
  return null
}

function emitProgress(loc) {
  if (!loc || !loc.start) return
  // 连续滚动时 relocated 很密，节流后再上报，避免进度条抖动
  const now = Date.now()
  if (now - lastProgressAt < 200) return
  lastProgressAt = now
  const pct = locationPercent(loc)
  const payload = { loc: loc.start.cfi || '' }
  if (pct !== null) payload.pct = pct
  emit('progress', payload)
}

/** 退出/切后台前立刻把当前位置交给上层（不等 relocated / 滚动防抖） */
function flush() {
  if (destroyed || !rendition) return
  try {
    const loc = rendition.location
    if (loc && loc.start && loc.start.cfi) {
      lastProgressAt = 0
      emitProgress(loc)
    }
  } catch (e) {
    /* ignore */
  }
}

let scrollTimer = 0
let lastScrollAt = 0
function onScroll() {
  lastScrollAt = Date.now()
  const c = scroller()
  guardScroll(c)
  nudgeFill(c)
  if (selOpen && c && Math.abs(c.scrollTop - selTop) > 16) {
    // 正文滚走了，浮在旧位置上的选词菜单要跟着收起
    selOpen = false
    emit('select', null)
  }
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => {
    if (destroyed || !rendition) return
    const cur = rendition.location || null
    const cfi = (cur && cur.start && cur.start.cfi) || ''
    const pct = locationPercent(cur)
    const payload = { loc: cfi }
    if (pct !== null) payload.pct = pct
    emit('progress', payload)
    lastProgressAt = Date.now()
  }, 240)
}

/**
 * 校验起读位置：只接受 epub.js 认得的 CFI / href。
 * 注意两点：
 * 1. 传进来的可能是别的阅读器留下的 JSON 位置串，直接丢给 display() 会抛
 *    “No Section Found” 并白屏；
 * 2. 它们记的 href 常常带压缩包前缀（OEBPS/Text/a.xhtml），而 spine 里是
 *    相对 OPF 的路径（Text/a.xhtml），所以逐级去掉前缀再匹配。
 */
function resolveTarget(target) {
  if (!target || !book) return undefined
  const raw = String(target).trim()
  if (!raw) return undefined
  const candidates = []
  const push = (v) => {
    if (v && candidates.indexOf(v) === -1) candidates.push(v)
  }
  const noHash = raw.split('#')[0]
  push(raw)
  push(noHash)
  let s = noHash
  while (s.indexOf('/') > -1) {
    s = s.slice(s.indexOf('/') + 1)
    push(s)
  }
  for (const c of candidates) {
    try {
      if (book.spine.get(c)) return c
    } catch (e) {
      /* 换下一个候选 */
    }
  }
  return undefined
}

let lastBox = { w: 0, h: 0 }
let resizeTimer = 0
let lastProgressAt = 0

/**
 * 尺寸变化后重排。
 * 注意 epub.js 的 manager.resize() 会 clear() 掉所有 view 却不重绘，
 * 而且它内部记录的是整数尺寸，所以这里必须先取整再比较，
 * 否则每次小数抖动都会把正文清空成白屏。
 */
function applyResize() {
  if (!rendition || !host.value || destroyed) return
  const w = Math.round(host.value.clientWidth)
  const h = Math.round(host.value.clientHeight)
  if (w < 2 || h < 2) return
  if (w === lastBox.w && h === lastBox.h) return
  // 滚动过程中不要重排：手机上系统栏/视口高度会抖几个像素，一重排全书高度都变，
  // 正在读的位置就漂了。等手指停下来再处理尺寸变化。
  if (Date.now() - lastScrollAt < 600) {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(applyResize, 400)
    return
  }
  lastBox = { w, h }
  let cfi = ''
  try {
    const cur = rendition.currentLocation()
    cfi = (cur && cur.start && cur.start.cfi) || ''
  } catch (e) {
    /* ignore */
  }
  const c = rendition.manager && rendition.manager.container
  const beforeMax = c ? c.scrollHeight - c.clientHeight : 0
  const ratio = c && beforeMax > 0 ? c.scrollTop / beforeMax : 0
  // 缓存的章节文档里插图是按旧宽度定的尺寸，先按新宽度改好再重排
  restyleCachedImageSizes()
  rendition.resize(w, h)
  if (c && beforeMax > 0) {
    // 重排后按比例回到原位置，旋转屏幕/缩放后不会跳到别处
    const max = c.scrollHeight - c.clientHeight
    if (max > 0) setScrollTop(c, ratio * max)
  }
  if (rendition.manager && !rendition.manager.views.length) {
    try {
      rendition.display(cfi || undefined)
    } catch (e) {
      /* ignore */
    }
  }
  tuneContinuous()
}

onMounted(async () => {
  try {
    book = ePub(props.buffer)
    rendition = book.renderTo(host.value, {
      width: '100%',
      height: '100%',
      // 连续纵向滚动：手指往下滑就看下面的内容，左右滑动再用 pageBy 翻一屏
      flow: 'scrolled',
      manager: 'continuous',
      spread: 'none',
      allowScriptedContent: false
    })
    rendition.hooks.content.register(bindTaps)
    rendition.on('relocated', emitProgress)
    // epub.js 渲染失败只发 displayerror，promise 既不 resolve 也不 reject，
    // 不接这个事件就会一直白屏
    rendition.on('displayerror', (err) => {
      emit('error', err instanceof Error ? err : new Error((err && err.message) || '章节渲染失败'))
    })
    // 等 spine 就绪再定位，否则章节查不到会从头开始，跨端续读就丢了
    // 加超时兜底：坏文件也不该一直转圈
    await Promise.race([book.ready.catch(() => {}), new Promise((r) => setTimeout(r, 8000))])
    // 主题样式随章节 XHTML 一起进 iframe：必须在第一次 display 之前挂上
    hookThemeBeforeLoad()
    // 先把上次存下的定位表装回去，这样首屏的百分比就是按字符算的，不会显示成「第几章」
    const cachedLocations = loadCachedLocations()
    let startTarget = resolveTarget(props.startLoc)
    // 只有百分比（别的阅读器留下的记录）时，用完整定位表反查 CFI，比按已加载高度猜位置准
    if (!startTarget && props.startPct > 0.005) {
      try {
        if (book.locations.total > 0) {
          const cfi = book.locations.cfiFromPercentage(Math.min(1, Math.max(0, props.startPct)))
          if (cfi) startTarget = cfi
        }
      } catch (e) {
        /* 定位表还没准备好：等后台生成完再定位 */
      }
    }
    try {
      await rendition.display(startTarget)
    } catch (e) {
      // 定位失败也要把书打开，从第一章开始，别停在白屏
      if (!startTarget) throw e
      startTarget = undefined
      await rendition.display()
    }
    disableTrim()
    lightenLocate()
    // 首屏沿用 epub.js 默认的 500px 填充范围快速出来，之后再把预载范围调大
    tuneContinuous()
    if (startTarget) scheduleAlign(startTarget)
    book.loaded.navigation
      .then((nav) => emit('toc', flattenToc(nav.toc)))
      .catch(() => emit('toc', []))
    if (host.value) {
      lastBox = { w: Math.round(host.value.clientWidth), h: Math.round(host.value.clientHeight) }
      observer = new ResizeObserver(() => {
        clearTimeout(resizeTimer)
        resizeTimer = setTimeout(applyResize, 140)
      })
      observer.observe(host.value)
      // 章内滚动不会有 relocated，单独听滚动容器，进度条才跟手
      const scroller = rendition.manager && rendition.manager.container
      if (scroller) {
        // 防止滚到边界时整页回弹，造成「内容又滑下来」的错觉
        scroller.style.overscrollBehavior = 'contain'
        // 关掉浏览器自带的 scroll anchoring：上方图片/字体晚到位变高时，Chrome 会自动把
        // scrollTop 补一遍，watchGrowth 又补一遍，正文会「刷新」似的一下往前跳两倍高度
        // （滚到封面下缘后突然跳到目录后面、进度 0% → 3% 就是这个）。位置补偿只留一套。
        scroller.style.overflowAnchor = 'none'
        scroller.addEventListener('scroll', onScroll, { passive: true })
        scroller.addEventListener('touchstart', () => {
          userInteracted = true
          noteTouch()
        }, { passive: true })
      }
    }
    // 开发期调试钩子：方便用 CDP 检查滚动/定位行为，生产构建不会保留
    if (import.meta.env.DEV) window.__rd = { book, rendition, locationPercent }
    if (!destroyed) emit('ready')
    // 首屏出来后趁用户在读第一屏，把预载范围补齐（后面几章提前排好，滚到章末不卡）
    setTimeout(() => {
      const m = rendition && rendition.manager
      if (!m || destroyed) return
      try {
        m.q.enqueue(() => m.check())
      } catch (e) {
        /* ignore */
      }
    }, 900)
    // 后台生成定位表，让百分比变准（不阻塞首屏）；已经缓存过就不重复算
    try {
      await book.ready
      if (destroyed) return
      if (!cachedLocations) {
        // epub.js 默认每章之间空等 100ms（几十章就要好几秒），这段时间百分比只能空着；
        // 解析本身很快，直接不等待（pause=0）让定位表尽快可用（只跑一次，之后直接读缓存）
        try {
          book.locations.pause = 0
        } catch (e) {
          /* ignore */
        }
        await book.locations.generate(1000)
        if (destroyed) return
        saveLocations()
      }
      // 只有百分比、又没有缓存定位表可反查的旧记录：等定位表出来再按真实位置打开一次
      if (!startTarget && props.startPct > 0.005 && !userInteracted) {
        try {
          const cfi = book.locations.cfiFromPercentage(Math.min(1, Math.max(0, props.startPct)))
          if (cfi) {
            startTarget = cfi
            await displayAt(cfi)
            if (!destroyed) scheduleAlign(cfi)
          }
        } catch (e) {
          /* 定位失败就留在开头 */
        }
      }
      const cur = rendition && rendition.currentLocation()
      if (cur) {
        lastProgressAt = 0
        emitProgress(cur)
      }
    } catch (e) {
      /* locations 失败不影响阅读，百分比等下次再校准 */
    }
  } catch (e) {
    emit('error', e)
  }
})

watch(
  () => [props.settings.fontSize, props.settings.lineHeight, props.settings.margin, props.settings.theme, props.settings.nightLevel],
  () => applyTheme()
)

onBeforeUnmount(() => {
  destroyed = true
  clearTimeout(alignTimer)
  clearTimeout(resizeTimer)
  clearTimeout(scrollTimer)
  if (observer) observer.disconnect()
  try {
    const scroller = rendition && rendition.manager && rendition.manager.container
    if (scroller) scroller.removeEventListener('scroll', onScroll)
  } catch (e) {
    /* ignore */
  }
  try {
    rendition && rendition.destroy()
  } catch (e) {
    /* ignore */
  }
  try {
    book && book.destroy()
  } catch (e) {
    /* ignore */
  }
  rendition = null
  book = null
})

/** 给 AI 助手用：取当前排版的正文，不整本上传 */
function getChapterText() {
  if (!host.value) return ''
  const frames = Array.from(host.value.querySelectorAll('iframe'))
  const parts = frames
    .map((f) => {
      try {
        const body = f.contentDocument && f.contentDocument.body
        return ((body && (body.innerText || body.textContent)) || '').replace(/\s+/g, ' ').trim()
      } catch (e) {
        return ''
      }
    })
    .filter(Boolean)
  return Array.from(new Set(parts)).join('\n').slice(0, 20000)
}

defineExpose({
  getChapterText,
  flush,
  // 必须把 instant 透传下去：父组件翻页时是先盖遮罩再瞬时跳位置，
  // 如果这里吞掉参数就会退回平滑滚动，看起来又是「内容滑上滑下」。
  next: (instant) => pageBy(1, instant),
  prev: (instant) => pageBy(-1, instant),
  goTo: (href) => {
    const target = resolveTarget(href)
    if (target) displayAt(target).catch(() => {})
  },
  seek: (pct) => {
    if (!book || !rendition) return
    const ratio = Math.min(1, Math.max(0, pct))
    try {
      if (book.locations && book.locations.length && book.locations.length()) {
        // 百分比要先换成 CFI；直接 display(0.5) 会被当成脊索引
        const cfi = book.locations.cfiFromPercentage(ratio)
        if (cfi) {
          displayAt(cfi).catch(() => {})
          return
        }
      }
    } catch (e) {
      /* 回退到脊索引 */
    }
    const items = spineItems()
    if (!items.length) return
    const idx = Math.min(items.length - 1, Math.max(0, Math.round(ratio * (items.length - 1))))
    if (items[idx]) displayAt(items[idx].href).catch(() => {})
  }
})
</script>

<template>
  <div ref="host" class="epub-host"></div>
</template>
