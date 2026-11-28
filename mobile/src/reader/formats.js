import JSZip from 'jszip'
import { marked } from 'marked'

export const READABLE = ['epub', 'pdf', 'txt', 'md', 'markdown', 'html', 'htm', 'xhtml', 'fb2', 'docx', 'cbz', 'zip']

export const FORMAT_LABEL = {
  epub: 'EPUB',
  pdf: 'PDF',
  txt: 'TXT',
  md: 'MD',
  html: '网页',
  fb2: 'FB2',
  docx: 'DOCX',
  cbz: '漫画'
}

export const FORMAT_TITLE = {
  epub: 'EPUB',
  pdf: 'PDF',
  txt: '纯文本',
  md: 'Markdown',
  html: '网页',
  fb2: 'FictionBook',
  docx: 'Word 文档',
  cbz: '漫画包'
}

export function extOf(filename) {
  const name = String(filename || '')
  const idx = name.lastIndexOf('.')
  return idx < 0 ? '' : name.slice(idx + 1).toLowerCase()
}

export function detectFormat(filename) {
  const ext = extOf(filename)
  if (ext === 'epub') return 'epub'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'txt') return 'txt'
  if (ext === 'md' || ext === 'markdown') return 'md'
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return 'html'
  if (ext === 'fb2') return 'fb2'
  if (ext === 'docx') return 'docx'
  if (ext === 'cbz' || ext === 'zip') return 'cbz'
  return 'unsupported'
}

export function isReadable(filename) {
  return detectFormat(filename) !== 'unsupported'
}

/** UTF-8 优先，乱码时回退 GBK（大量中文 txt 是 GBK） */
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer)
  // 去 BOM
  let start = 0
  if (bytes.length > 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3
  const slice = bytes.subarray(start)
  let text = ''
  try {
    text = new TextDecoder('utf-8', { fatal: false }).decode(slice)
  } catch (e) {
    text = ''
  }
  const bad = (text.match(/\uFFFD/g) || []).length
  if (!text || bad > Math.max(8, text.length / 2000)) {
    for (const label of ['gbk', 'gb18030', 'big5']) {
      try {
        const alt = new TextDecoder(label, { fatal: false }).decode(slice)
        const altBad = (alt.match(/\uFFFD/g) || []).length
        if (altBad < bad) {
          text = alt
          break
        }
      } catch (e) {
        /* 浏览器不支持该编码 */
      }
    }
  }
  return text.replace(/\r\n?/g, '\n')
}

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function sanitizeHtml(html) {
  let out = String(html || '')
  out = out.replace(/<script[\s\S]*?<\/script>/gi, '')
  out = out.replace(/<style[\s\S]*?<\/style>/gi, '')
  out = out.replace(/<(iframe|object|embed|link|meta)[\s\S]*?>/gi, '')
  out = out.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
  out = out.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
  out = out.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
  out = out.replace(/javascript:/gi, '')
  return out
}

function txtToHtml(text) {
  // 常见章节标题：第X章 / Chapter N / 序章 等（中文没有 \b 词边界，不能加）
  const headingRe = /^\s*(第[0-9零一二三四五六七八九十百千]+[章节回卷篇]|序[章言]|楔子|尾声|后记|Chapter\s+\d+)/i
  const blocks = text.split(/\n{2,}/)
  const out = []
  for (const raw of blocks) {
    const block = raw.trim()
    if (!block) continue
    const lines = block.split('\n')
    if (lines.length === 1 && headingRe.test(block)) {
      out.push('<h2>' + escapeHtml(block) + '</h2>')
    } else {
      out.push('<p>' + lines.map((l) => escapeHtml(l.trim())).join('<br>') + '</p>')
    }
  }
  return out.join('\n')
}

function fb2ToHtml(text) {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  if (doc.querySelector('parsererror')) return txtToHtml(text)
  const out = []
  const title = doc.querySelector('book-title') || doc.querySelector('title-info title')
  if (title && title.textContent.trim()) out.push('<h1>' + escapeHtml(title.textContent.trim()) + '</h1>')
  const authors = Array.from(doc.querySelectorAll('title-info author'))
    .map((a) => [a.querySelector('first-name'), a.querySelector('last-name')].filter(Boolean).map((n) => n.textContent.trim()).filter(Boolean).join(' '))
    .filter(Boolean)
  if (authors.length) out.push('<p class="rd-byline">' + escapeHtml(authors.join('、')) + '</p>')
  const bodies = Array.from(doc.querySelectorAll('body'))
  for (const body of bodies) {
    for (const node of Array.from(body.children)) {
      const tag = node.tagName.toLowerCase()
      if (tag === 'section') {
        for (const child of Array.from(node.children)) {
          const t = child.tagName.toLowerCase()
          if (t === 'title') out.push('<h2>' + escapeHtml(child.textContent.trim()) + '</h2>')
          else if (t === 'p') out.push('<p>' + escapeHtml(child.textContent.trim()) + '</p>')
          else if (t === 'subtitle') out.push('<h3>' + escapeHtml(child.textContent) + '</h3>')
        }
      } else if (tag === 'title') {
        out.push('<h2>' + escapeHtml(node.textContent.trim()) + '</h2>')
      } else if (tag === 'p') {
        out.push('<p>' + escapeHtml(node.textContent.trim()) + '</p>')
      } else if (tag === 'epigraph' || tag === 'annotation') {
        out.push('<blockquote>' + escapeHtml(node.textContent.trim()) + '</blockquote>')
      }
    }
  }
  return out.join('\n') || txtToHtml(text)
}

export async function buildTextHtml(buffer, format) {
  const text = decodeText(buffer)
  if (format === 'md') {
    const html = marked.parse(text, { breaks: true, gfm: true })
    return sanitizeHtml(html)
  }
  if (format === 'html') {
    const m = text.match(/<body[^>]*>([\s\S]*?)<\/body>/i)
    return sanitizeHtml(m ? m[1] : text)
  }
  if (format === 'fb2') return fb2ToHtml(text)
  return txtToHtml(text)
}

export async function buildDocxHtml(buffer) {
  const mammoth = (await import('mammoth/mammoth.browser.js')).default
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer })
  return sanitizeHtml(result.value || '<p>文档内容为空</p>')
}

const IMAGE_RE = /\.(jpe?g|png|gif|webp|bmp|avif)$/i

export async function buildCbzPages(buffer) {
  const zip = await JSZip.loadAsync(buffer)
  const names = Object.keys(zip.files)
    .filter((n) => !zip.files[n].dir && IMAGE_RE.test(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  if (!names.length) throw new Error('压缩包里没有图片')
  const pages = []
  for (const name of names) {
    const blob = await zip.files[name].async('blob')
    pages.push({ name, url: URL.createObjectURL(blob) })
  }
  return pages
}

export function revokePages(pages) {
  for (const p of pages || []) {
    if (p && p.url) URL.revokeObjectURL(p.url)
  }
}
