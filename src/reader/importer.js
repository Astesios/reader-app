import JSZip from 'jszip'
import DOMPurify from 'dompurify'
import { saveBook, putChapters, uid, now } from '../storage/repo.js'
import { splitChapters } from './txt.js'

const COVER_PALETTE = [
  'linear-gradient(158deg, #4a5f52 0%, #6f8a76 50%, #9cb09a 100%)',
  'linear-gradient(158deg, #6f4634 0%, #a4714f 46%, #c08a63 100%)',
  'linear-gradient(158deg, #2e4a3e 0%, #496b58 48%, #7c9a7c 100%)',
  'linear-gradient(158deg, #37415c 0%, #5d6a84 46%, #96a0b0 100%)',
  'linear-gradient(158deg, #53405f 0%, #6f5680 46%, #9c81a8 100%)',
  'linear-gradient(158deg, #47543d 0%, #6c7a55 48%, #99a473 100%)'
]

function pickCover(seed = '') {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return COVER_PALETTE[h % COVER_PALETTE.length]
}

function decode(buffer) {
  const bytes = new Uint8Array(buffer)
  // BOM 探测
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder('gbk').decode(bytes)
    } catch {
      return new TextDecoder('utf-8').decode(bytes)
    }
  }
}

export async function importPlainText(text, fallbackTitle = '未命名文稿') {
  const chapters = splitChapters(text)
  if (!chapters.length) throw new Error('文本为空')
  const title = guessTitle(chapters, fallbackTitle)
  return persistBook({ title, author: '佚名', chapters })
}

function guessTitle(chapters, fallback) {
  if (chapters.length > 1) return fallback
  const first = chapters[0].content.split('\n').find((l) => l.trim().length > 0)
  if (first && first.trim().length <= 24) return first.trim()
  return fallback
}

async function persistBook({ title, author, chapters, cover, sourceId = null, origin = 'local', fileBlob = null, fileName = '' }) {
  const id = uid('book')
  const stamp = now()
  const book = {
    id,
    title,
    author: author || '佚名',
    kind: '',
    status: 'reading',
    progress: 0,
    currentChapter: 0,
    currentChapterTitle: chapters[0]?.title || '正文',
    coverBg: pickCover(title + author),
    cover: cover || null,
    totalChapters: chapters.length,
    toc: chapters.map((c, i) => ({ index: i, title: c.title || `第 ${i + 1} 章` })),
    sourceId,
    origin,
    fileName,
    createdAt: stamp,
    updatedAt: stamp,
    lastReadAt: stamp
  }
  await saveBook(book)
  await putChapters(id, chapters)
  if (fileBlob) {
    const { db } = await import('../storage/db.js')
    await db.bookFiles.put({ bookId: id, blob: fileBlob, name: fileName, type: fileBlob.type, size: fileBlob.size })
  }
  return book
}

export async function importBookFile(file) {
  const name = file.name || '未命名'
  const ext = name.split('.').pop()?.toLowerCase()
  if (ext === 'epub' || file.type === 'application/epub+zip') {
    return importEpub(file)
  }
  if (ext === 'txt' || file.type.startsWith('text/')) {
    const text = decode(await file.arrayBuffer())
    const chapters = splitChapters(text)
    if (!chapters.length) throw new Error('没有解析到正文')
    const title = name.replace(/\.[^.]+$/, '')
    return persistBook({ title, author: '佚名', chapters, fileBlob: file, fileName: name })
  }
  throw new Error('仅支持 TXT 与 EPUB')
}

/** ---------- EPUB ---------- */
export async function importEpub(file) {
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const containerEntry = zip.file('META-INF/container.xml')
  if (!containerEntry) throw new Error('不是有效的 EPUB（缺少 container.xml）')
  const containerXml = await containerEntry.async('text')
  const rootPath = /full-path="([^"]+)"/.exec(containerXml)?.[1]
  if (!rootPath) throw new Error('EPUB 缺少 OPF 路径')
  const opfEntry = zip.file(rootPath)
  if (!opfEntry) throw new Error('EPUB 缺少 OPF 文件')
  const opf = new DOMParser().parseFromString(await opfEntry.async('text'), 'application/xml')
  const baseDir = rootPath.includes('/') ? rootPath.slice(0, rootPath.lastIndexOf('/') + 1) : ''

  const meta = (tag) =>
    [...opf.getElementsByTagName('dc:' + tag)].map((n) => n.textContent.trim())[0] || ''
  const title = meta('title') || file.name.replace(/\.[^.]+$/, '')
  const author = meta('creator') || '佚名'

  const manifest = new Map()
  for (const item of [...opf.getElementsByTagName('item')]) {
    manifest.set(item.getAttribute('id'), {
      href: item.getAttribute('href'),
      type: item.getAttribute('media-type')
    })
  }
  const spine = [...opf.getElementsByTagName('itemref')]
    .map((n) => manifest.get(n.getAttribute('idref')))
    .filter(Boolean)

  const chapters = []
  for (let i = 0; i < spine.length; i++) {
    const item = spine[i]
    const path = resolvePath(baseDir, item.href)
    const entry = zip.file(path)
    if (!entry) continue
    let html = await entry.async('text')
    html = await inlineImages(zip, baseDir, path, html)
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const heading =
      doc.querySelector('h1, h2, h3, .title, title')?.textContent?.trim() || `第 ${i + 1} 节`
    const bodyHtml = doc.body ? doc.body.innerHTML : html
    const safe = DOMPurify.sanitize(bodyHtml, {
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'link', 'style'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick']
    })
    chapters.push({ title: heading.slice(0, 60), html: safe, content: '', source: 'epub' })
  }
  if (!chapters.length) throw new Error('EPUB 中没有可读章节')

  return persistBook({
    title,
    author,
    chapters,
    fileBlob: file,
    fileName: file.name,
    origin: 'epub'
  })
}

function resolvePath(baseDir, href) {
  const parts = (baseDir + href).split('/')
  const out = []
  for (const p of parts) {
    if (!p || p === '.') continue
    if (p === '..') out.pop()
    else out.push(p)
  }
  return out.join('/')
}

async function inlineImages(zip, baseDir, chapterPath, html) {
  const dir = chapterPath.includes('/') ? chapterPath.slice(0, chapterPath.lastIndexOf('/') + 1) : baseDir
  const tasks = []
  const re = /<img[^>]+src="([^"]+)"[^>]*>/gi
  let m
  const found = []
  while ((m = re.exec(html))) found.push({ src: m[1], full: m[0] })
  for (const img of found) {
    const path = resolvePath(dir, img.src)
    const entry = zip.file(path) || zip.file(decodeURIComponent(path))
    if (!entry) continue
    tasks.push(
      entry.async('base64').then((b64) => {
        const ext = path.split('.').pop()?.toLowerCase()
        const mime =
          ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'svg' ? 'image/svg+xml' : 'image/jpeg'
        html = html.replace(img.full, img.full.replace(img.src, `data:${mime};base64,${b64}`))
      })
    )
  }
  await Promise.all(tasks)
  return html
}
