// 系列（套装书）相关的小工具：从书名猜册号、分组、缺册提示

const CN_DIGITS = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

function cnNumber(text) {
  if (/^\d+$/.test(text)) return Number(text)
  if (text === '十') return 10
  if (text.includes('十')) {
    const [head, tail] = text.split('十')
    const tens = head ? CN_DIGITS[head] ?? 1 : 1
    const ones = tail ? CN_DIGITS[tail] ?? 0 : 0
    return tens * 10 + ones
  }
  return CN_DIGITS[text] ?? null
}

/** 从书名里猜册号：第3册 / 第三卷 / 「3：」这种前缀编号，猜不到返回 null */export function parseVolume(title) {
  const s = String(title || '')
  let m = s.match(/第\s*([0-9]{1,3}|[一二三四五六七八九十]{1,3})\s*[册卷部集]/)
  if (m) return cnNumber(m[1])
  m = s.match(/([0-9]{1,3})\s*[：:、]/)
  if (m) return Number(m[1])
  return null
}

export function sortByVolume(books) {
  return [...books].sort((a, b) => {
    const na = parseVolume(a.title)
    const nb = parseVolume(b.title)
    if (na != null && nb != null && na !== nb) return na - nb
    if (na != null && nb == null) return -1
    if (na == null && nb != null) return 1
    return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN')
  })
}

/** 按 series 字段分组；没填系列的留在 loose 里平铺 */
export function buildSeries(books) {
  const map = new Map()
  const loose = []
  for (const b of books) {
    const name = String(b.series || '').trim()
    if (!name) {
      loose.push(b)
      continue
    }
    if (!map.has(name)) map.set(name, [])
    map.get(name).push(b)
  }
  const groups = [...map.entries()].map(([name, items]) => ({ name, books: sortByVolume(items) }))
  groups.sort(
    (a, b) =>
      b.books.length - a.books.length || a.name.localeCompare(b.name, 'zh-Hans-CN')
  )
  return { groups, loose }
}

function ranges(nums) {
  const out = []
  let start = nums[0]
  let prev = nums[0]
  for (let i = 1; i <= nums.length; i++) {
    const cur = nums[i]
    if (cur === prev + 1) {
      prev = cur
      continue
    }
    out.push(start === prev ? String(start) : `${start}–${prev}`)
    start = cur
    prev = cur
  }
  return out.join('、')
}

/** 缺册提示：1-8、12 有 → 「缺第 9–11 册」 */
export function missingVolumes(group) {
  const nums = group.books
    .map((b) => parseVolume(b.title))
    .filter((n) => n != null && n > 0)
    .sort((a, b) => a - b)
  if (nums.length < 2) return ''
  const max = nums[nums.length - 1]
  if (max < 2 || max > 200) return ''
  const have = new Set(nums)
  const missing = []
  for (let i = 1; i <= max; i++) if (!have.has(i)) missing.push(i)
  if (!missing.length) return ''
  return `缺第 ${ranges(missing)} 册`
}

/** 自动识别：书名基名一致或前 4 字一致、且满 3 本的候补分组 */
export function detectSeries(books) {
  const pool = books.filter((b) => !String(b.series || '').trim())
  const found = new Map()

  const add = (name, items) => {
    const key = String(name || '').trim()
    if (!key || key.length < 2 || items.length < 3) return
    const prev = found.get(key)
    if (!prev || prev.length < items.length) found.set(key, items)
  }

  const byBase = new Map()
  for (const b of pool) {
    const title = String(b.title || '').replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '')
    const base = title.split(/[0-9：:（(・·\-—\s]/)[0].trim()
    if (base.length < 2) continue
    if (!byBase.has(base)) byBase.set(base, [])
    byBase.get(base).push(b)
  }
  byBase.forEach((items, base) => add(base, items))

  const byHead = new Map()
  for (const b of pool) {
    const head = String(b.title || '')
      .replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '')
      .slice(0, 4)
    if (head.length < 4) continue
    if (!byHead.has(head)) byHead.set(head, [])
    byHead.get(head).push(b)
  }
  byHead.forEach((items) => {
    let prefix = String(items[0].title || '').trim()
    for (const b of items) {
      const t = String(b.title || '').trim()
      let i = 0
      while (i < prefix.length && i < t.length && prefix[i] === t[i]) i++
      prefix = prefix.slice(0, i)
    }
    prefix = prefix.replace(/[0-9：:（(・·\-—\s]+$/, '').trim()
    add(prefix, items)
  })

  return [...found.entries()].map(([name, items]) => ({ name, books: sortByVolume(items) }))
}

/** 书名的基名，和服务端 title_base 保持一致：「罗马人的故事13：…」→「罗马人的故事」 */
export function titleBase(title) {
  const t = String(title || '').trim()
  return t.split(/[0-9０-９：:（(・·\-—\s/]/)[0].replace(/^[《》<>"'\s]+|[《》<>"'\s]+$/g, '')
}

/** 库里已有的系列名（去重） */
export function seriesNamesOf(books) {
  const set = new Set()
  for (const b of books || []) {
    if (b.deleted) continue
    const name = String(b.series || '').trim()
    if (name) set.add(name)
  }
  return [...set]
}

/**
 * 新书该归到哪个已有系列：书名以系列名开头 / 基名相同 / 系列名（≥4 字）出现在书名里。
 * 命中多个取最长（最具体）的那个；宁可漏归也不套错。
 */
export function matchSeries(title, books) {
  const t = String(title || '').trim()
  if (!t) return ''
  const base = titleBase(t)
  let best = ''
  for (const name of seriesNamesOf(books)) {
    if (name.length < 2) continue
    const hit = t.startsWith(name) || base === name || (name.length >= 4 && t.includes(name))
    if (hit && name.length > best.length) best = name
  }
  return best
}

/**
 * 还没有这个系列，但库里已有 2 本以上同基名的散书 → 建议建系列。
 * 只给建议，必须用户点了才写库。
 */
export function suggestSeries(title, books) {
  const base = titleBase(title)
  if (base.length < 2) return null
  const sibs = (books || []).filter(
    (b) => !b.deleted && !String(b.series || '').trim() && titleBase(b.title) === base
  )
  if (sibs.length < 2) return null
  return { name: base, books: sibs }
}
