import { icon } from '../ui/icons.js'
import { esc, clamp } from '../ui/dom.js'
import { toast, openSheet } from '../ui/feedback.js'
import { navigate } from '../app/router.js'
import {
  getBook,
  getProgress,
  getSettings,
  setSettings,
  saveProgress,
  addHistory,
  addBookmark
} from '../storage/repo.js'
import { db } from '../storage/db.js'
import { Paginator, estimateGlobalPercent } from '../reader/paginator.js'
import { resolveChapter } from '../reader/chapterResolver.js'
import { assertRequestActive } from '../sources/fetcher.js'
import DOMPurify from 'dompurify'

const state = {
  book: null,
  chapterIndex: 0,
  chapter: null,
  settings: null,
  paginator: null,
  pages: 1,
  page: 0,
  offset: 0,
  menuOpen: false,
  historyId: null,
  saveTimer: 0,
  chapterPages: {}
}

let rootEl = null
let cleanupFns = []
let routeSignal
let chapterRequest

export async function mountReader(container, { bookId, chapter, signal }) {
  const book = await getBook(bookId)
  assertRequestActive(signal)
  if (!book) {
    container.innerHTML = `<div class="empty" style="padding-top:120px">${icon('info')}<p>找不到这本书。</p></div>`
    return () => {}
  }
  const settings = await getSettings()
  const progress = await getProgress(bookId)
  assertRequestActive(signal)

  routeSignal = signal
  state.book = book
  state.chapter = null
  state.contentSourceId = null
  state.settings = settings
  const initialChapter =
    chapter != null && chapter !== '' ? Number(chapter) : (progress?.chapterIndex ?? book.currentChapter ?? 0)
  state.chapterIndex = clamp(initialChapter || 0, 0, Math.max(0, (book.totalChapters || 1) - 1))
  state.offset = progress?.offset || 0
  state.menuOpen = false
  state.chapterPages = {}

  container.innerHTML = `
    <div class="reader" data-theme="${settings.theme}" data-font="${settings.fontFamily}">
      <div class="reader-stage" id="reader-stage">
        <div class="reader-viewport" id="reader-viewport">
          <div class="reader-content" id="reader-content"></div>
        </div>
      </div>

      <header class="reader-top">
        <button class="reader-btn" id="reader-back" aria-label="返回">${icon('arrowLeft')}</button>
        <div class="reader-title" id="reader-title"></div>
        <button class="reader-btn" id="reader-bookmark" aria-label="书签">${icon('bookmark')}</button>
        <button class="reader-btn" id="reader-toc" aria-label="目录">${icon('list')}</button>
      </header>

      <footer class="reader-foot">
        <div class="reader-foot-row">
          <span class="pct" id="reader-pct">0%</span>
          <div class="reader-progress-line"><i id="reader-progress" style="width:0%"></i></div>
          <button class="reader-btn" id="reader-settings" aria-label="阅读设置" style="width:32px;height:32px">${icon('type')}</button>
        </div>
        <div class="reader-foot-row" style="margin-top:2px">
          <span class="chapter-label" id="reader-chapter"></span>
        </div>
      </footer>

      <div class="chapter-hint" id="chapter-hint"></div>
    </div>
  `
  rootEl = container.querySelector('.reader')
  applySettingsToDom()

  const viewport = rootEl.querySelector('#reader-viewport')
  const content = rootEl.querySelector('#reader-content')
  state.paginator = new Paginator({
    viewport,
    content,
    onPageChange: ({ page, pages }) => {
      state.page = page
      state.pages = pages
      updateProgressUI()
      scheduleSave()
    }
  })

  bindEvents()
  const mountedRoot = rootEl
  startHistory().catch(console.warn)
  Promise.resolve(document.fonts?.ready).then(() => {
    if (rootEl !== mountedRoot || signal?.aborted || chapterRequest || state.chapter) return
    return openChapter(state.chapterIndex, { offset: state.offset, first: true })
  }).catch(console.warn)

  return () => {
    if (rootEl === mountedRoot) return teardown()
  }
}

function applySettingsToDom() {
  const s = state.settings
  if (!rootEl) return
  rootEl.dataset.theme = s.theme
  rootEl.dataset.font = s.fontFamily
  rootEl.style.setProperty('--reader-fs', `${s.fontSize}px`)
  rootEl.style.setProperty('--reader-lh', String(s.lineHeight))
  rootEl.style.setProperty('--reader-ls', `${s.letterSpacing}px`)
  rootEl.style.setProperty('--reader-pad', `${s.readerPadding}px`)
  const content = rootEl.querySelector('#reader-content')
  content.classList.toggle('indent-off', !s.paragraphIndent)
}

async function openChapter(index, { offset = 0, first = false } = {}) {
  const book = state.book
  const total = book.totalChapters || 1
  if (index < 0 || index >= total || routeSignal?.aborted || chapterRequest?.index === index) return

  chapterRequest?.controller.abort()
  const request = { index, controller: new AbortController() }
  chapterRequest = request
  const parent = routeSignal
  const cancel = () => request.controller.abort()
  parent?.addEventListener('abort', cancel, { once: true })

  showChapterHint('正在获取章节…', 1200)
  let result
  try {
    result = await resolveChapter(book, index, {
      signal: request.controller.signal,
      onFallback: () => showChapterHint('当前书源无法读取，正在查找同一章节…')
    })
    assertRequestActive(request.controller.signal)
  } catch (error) {
    if (!request.controller.signal.aborted && chapterRequest === request) {
      hideChapterHint()
      toast(error.message || '章节获取失败')
    }
    return
  } finally {
    parent?.removeEventListener('abort', cancel)
    if (chapterRequest === request) chapterRequest = null
  }
  const { chapter, alternate } = result
  hideChapterHint()
  if (alternate && chapter.sourceId !== state.contentSourceId) toast(`已切换到「${alternate}」读取本章`)
  state.contentSourceId = chapter.sourceId || book.sourceId
  state.chapterIndex = index
  state.chapter = chapter
  state.offset = offset
  renderChapter(chapter)

  state.paginator.layout({ mode: state.settings.pageMode, keepOffset: offset })
  if (state.settings.pageMode === 'page') {
    state.page = state.paginator.page
    state.pages = state.paginator.pages
    state.chapterPages[index] = state.paginator.pages
  } else {
    state.page = 0
    state.pages = 1
  }
  updateProgressUI()
  rootEl.querySelector('#reader-title').textContent = book.title
  rootEl.querySelector('#reader-chapter').textContent = chapter.title
  if (!first) hideMenu()
  scheduleSave(120)
  if (state.settings.pageMode === 'scroll') {
    rootEl.querySelector('#reader-viewport').scrollTop = 0
    if (offset) state.paginator.scrollToOffset(offset)
  }
}

function renderChapter(chapter) {
  const content = rootEl.querySelector('#reader-content')
  let html
  if (chapter.html) {
    html = DOMPurify.sanitize(chapter.html, {
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'link', 'style', 'form', 'input'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick', 'style']
    })
  } else {
    const title = chapter.title ? `<p class="chapter-title">${esc(chapter.title)}</p>` : ''
    const paras = String(chapter.content || '')
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${esc(p)}</p>`)
      .join('')
    html = title + paras
  }
  content.innerHTML = html
  content.scrollTop = 0
  state.paginator._textMap = null
}

function updateProgressUI() {
  const total = state.book.totalChapters || 1
  const pct = estimateGlobalPercent({
    chapterIndex: state.chapterIndex,
    chapterPages: state.pages,
    page: state.page,
    totalChapters: total
  })
  state.percent = pct
  rootEl.querySelector('#reader-progress').style.width = `${(pct * 100).toFixed(1)}%`
  rootEl.querySelector('#reader-pct').textContent = `${Math.round(pct * 100)}%`
}

function scheduleSave(delay = 500) {
  clearTimeout(state.saveTimer)
  state.saveTimer = setTimeout(saveNow, delay)
}

async function saveNow() {
  const book = state.book
  if (!book || !state.chapter) return
  const chapter = state.chapter
  const paginator = state.paginator
  let offset = state.offset
  try {
    if (paginator) offset = paginator.offsetOfPage(state.page)
  } catch {
    /* 页面已卸载时忽略测量失败 */
  }
  state.offset = offset
  const pct = state.percent || 0
  const payload = {
    chapterIndex: state.chapterIndex,
    chapterTitle: chapter?.title || '',
    page: state.page,
    pages: state.pages,
    offset,
    percent: pct
  }
  await saveProgress(book.id, payload)
  await db.books.update(book.id, {
    progress: pct,
    currentChapter: payload.chapterIndex,
    currentChapterTitle: payload.chapterTitle,
    lastReadAt: Date.now()
  })
}

function nextPage() {
  if (state.settings.pageMode === 'scroll') {
    const vp = rootEl.querySelector('#reader-viewport')
    const atBottom = vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 40
    if (atBottom) nextChapter()
    else vp.scrollBy({ top: vp.clientHeight - 60, behavior: 'smooth' })
    return
  }
  if (!state.paginator.next()) nextChapter()
}

function prevPage() {
  if (state.settings.pageMode === 'scroll') {
    const vp = rootEl.querySelector('#reader-viewport')
    if (vp.scrollTop < 40) prevChapter()
    else vp.scrollBy({ top: -(vp.clientHeight - 60), behavior: 'smooth' })
    return
  }
  if (!state.paginator.prev()) prevChapter()
}

async function nextChapter() {
  if (state.chapterIndex + 1 >= (state.book.totalChapters || 1)) {
    toast('已经是最后一章了')
    return
  }
  await saveNow()
  await openChapter(state.chapterIndex + 1, { offset: 0 })
}

async function prevChapter() {
  if (state.chapterIndex <= 0) {
    toast('已经是第一章了')
    return
  }
  await saveNow()
  await openChapter(state.chapterIndex - 1, { offset: 0 })
}

function toggleMenu(open = !state.menuOpen) {
  state.menuOpen = open
  rootEl.classList.toggle('menu-open', open)
}

function hideMenu() {
  toggleMenu(false)
}

/* ---------------- 手势 ---------------- */
function bindEvents() {
  const stage = rootEl.querySelector('#reader-stage')
  const viewport = rootEl.querySelector('#reader-viewport')

  let startX = 0
  let startY = 0
  let startT = 0
  let dragging = false
  let dx = 0
  let decided = false

  const down = (e) => {
    if (e.target.closest('button')) return
    startX = e.clientX
    startY = e.clientY
    startT = performance.now()
    dragging = state.settings.pageMode === 'page'
    decided = false
    dx = 0
    stage.setPointerCapture?.(e.pointerId)
  }
  const move = (e) => {
    if (!dragging) return
    const mx = e.clientX - startX
    const my = e.clientY - startY
    if (!decided) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return
      if (Math.abs(my) > Math.abs(mx) * 1.2) {
        dragging = false
        return
      }
      decided = true
    }
    dx = mx
    state.paginator.drag(dx)
  }
  const up = (e) => {
    if (!dragging) return
    const mx = e.clientX - startX
    const my = e.clientY - startY
    const dt = Math.max(1, performance.now() - startT)
    const velocity = mx / dt
    const isTap = Math.abs(mx) < 8 && Math.abs(my) < 8
    dragging = false
    if (isTap) {
      const rect = viewport.getBoundingClientRect()
      const ratio = (e.clientX - rect.left) / rect.width
      if (ratio < 0.3) prevPage()
      else if (ratio > 0.7) nextPage()
      else toggleMenu()
      return
    }
    if (decided) {
      state.paginator.settle(dx, velocity)
    }
  }

  stage.addEventListener('pointerdown', down)
  stage.addEventListener('pointermove', move)
  stage.addEventListener('pointerup', up)
  stage.addEventListener('pointercancel', up)

  // 点击章节边缘（无拖拽）也要支持键盘
  const onKey = (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ') {
      e.preventDefault()
      nextPage()
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      prevPage()
    } else if (e.key === 'Escape') {
      hideMenu()
    }
  }
  document.addEventListener('keydown', onKey)

  rootEl.querySelector('#reader-back').addEventListener('click', async () => {
    const book = state.book
    await saveNow()
    if (state.book === book) navigate(`/book/${book.id}`)
  })
  rootEl.querySelector('#reader-toc').addEventListener('click', openToc)
  rootEl.querySelector('#reader-bookmark').addEventListener('click', addBookmarkFromReader)
  rootEl.querySelector('#reader-settings').addEventListener('click', openReaderSettings)
  rootEl.querySelector('#reader-title').addEventListener('click', () => toggleMenu(true))

  const onResize = debounce(() => {
    if (!rootEl) return
    const offset = state.paginator.offsetOfPage(state.page)
    state.paginator.layout({ mode: state.settings.pageMode, keepOffset: offset })
    state.pages = state.paginator.pages
    updateProgressUI()
  }, 160)
  window.addEventListener('resize', onResize)
  window.addEventListener('orientationchange', onResize)

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      saveNow()
      endHistory()
    }
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', saveNow)

  cleanupFns.push(() => {
    stage.removeEventListener('pointerdown', down)
    stage.removeEventListener('pointermove', move)
    stage.removeEventListener('pointerup', up)
    stage.removeEventListener('pointercancel', up)
    document.removeEventListener('keydown', onKey)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('resize', onResize)
    window.removeEventListener('orientationchange', onResize)
    window.removeEventListener('pagehide', saveNow)
  })
}

/* ---------------- 目录 ---------------- */
function openToc() {
  const toc = state.book.toc || []
  const body = document.createElement('div')
  if (!toc.length) {
    body.innerHTML = `<div class="empty">${icon('list')}<p>目录还是空的</p></div>`
  } else {
    body.innerHTML = `<div class="toc-list">${toc
      .map(
        (t) => `<button class="toc-item" data-index="${t.index}" data-current="${t.index === state.chapterIndex}">
          <span class="toc-index">${t.index + 1}</span>
          <span class="toc-title">${esc(t.title)}</span>
        </button>`
      )
      .join('')}</div>`
  }
  const { close } = openSheet({ title: '目录', subtitle: `${toc.length || state.book.totalChapters || 0} 章`, body })
  if (toc.length) {
    const current = body.querySelector('[data-current="true"]')
    if (current) requestAnimationFrame(() => current.scrollIntoView({ block: 'center' }))
    body.querySelectorAll('.toc-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        close()
        await saveNow()
        await openChapter(Number(btn.dataset.index), { offset: 0 })
      })
    })
  }
}

/* ---------------- 书签 ---------------- */
async function addBookmarkFromReader() {
  const offset = state.paginator.offsetOfPage(state.page)
  const text = excerptAt(offset)
  await addBookmark({
    bookId: state.book.id,
    chapterId: `${state.book.id}:${state.chapterIndex}`,
    chapterIndex: state.chapterIndex,
    chapterTitle: state.chapter?.title || '',
    offset,
    page: state.page,
    excerpt: text,
    type: 'bookmark'
  })
  toast('已添加书签')
}

function excerptAt(offset) {
  const range = state.paginator.rangeAt(offset)
  if (!range) return ''
  let node = range.startContainer
  while (node && node.nodeType !== 1) node = node.parentNode
  return (node?.textContent || '').trim().slice(0, 60)
}

/* ---------------- 阅读设置 ---------------- */
function openReaderSettings() {
  const s = { ...state.settings }
  const body = document.createElement('div')
  body.className = 'reader-settings'
  body.innerHTML = `
    <div class="setting-block">
      <div class="setting-label">字号</div>
      <div class="font-stepper">
        <button data-act="fs-down" aria-label="减小字号">A−</button>
        <span class="fs-value"><span id="fs-value">${s.fontSize}</span> pt</span>
        <button data-act="fs-up" aria-label="增大字号">A+</button>
      </div>
    </div>
    <div class="setting-block">
      <div class="setting-label">行距</div>
      <div class="seg" id="lh-seg">
        ${[1.55, 1.75, 1.95]
          .map((v) => `<button data-lh="${v}" aria-pressed="${Math.abs(v - s.lineHeight) < 0.01}">${v === 1.55 ? '紧凑' : v === 1.75 ? '标准' : '宽松'}</button>`)
          .join('')}
      </div>
    </div>
    <div class="setting-block">
      <div class="setting-label">字体</div>
      <div class="seg" id="font-seg">
        <button data-font="serif" aria-pressed="${s.fontFamily === 'serif'}">宋体</button>
        <button data-font="sans" aria-pressed="${s.fontFamily === 'sans'}">黑体</button>
      </div>
    </div>
    <div class="setting-block">
      <div class="setting-label">主题</div>
      <div class="theme-row" id="theme-row">
        <button class="theme-dot" data-theme="paper" aria-pressed="${s.theme === 'paper'}">纸质</button>
        <button class="theme-dot" data-theme="sepia" aria-pressed="${s.theme === 'sepia'}">米黄</button>
        <button class="theme-dot" data-theme="night" aria-pressed="${s.theme === 'night'}">夜间</button>
      </div>
    </div>
    <div class="setting-block">
      <div class="setting-label">翻页</div>
      <div class="seg" id="mode-seg">
        <button data-mode="page" aria-pressed="${s.pageMode === 'page'}">左右翻页</button>
        <button data-mode="scroll" aria-pressed="${s.pageMode === 'scroll'}">上下滚动</button>
      </div>
    </div>
    <div class="setting-block">
      <div class="setting-label">首行缩进</div>
      <div class="seg" id="indent-seg">
        <button data-indent="1" aria-pressed="${s.paragraphIndent}">开启</button>
        <button data-indent="0" aria-pressed="${!s.paragraphIndent}">关闭</button>
      </div>
    </div>
  `
  const { close } = openSheet({ title: '阅读设置', body })

  const commit = async (patch) => {
    Object.assign(state.settings, patch)
    applySettingsToDom()
    await setSettings(patch)
    const offset = state.paginator.offsetOfPage(state.page)
    state.paginator.layout({ mode: state.settings.pageMode, keepOffset: offset })
    state.pages = state.paginator.pages
    updateProgressUI()
  }

  body.querySelector('[data-act="fs-down"]').addEventListener('click', () => {
    const v = clamp(state.settings.fontSize - 1, 13, 26)
    body.querySelector('#fs-value').textContent = v
    commit({ fontSize: v })
  })
  body.querySelector('[data-act="fs-up"]').addEventListener('click', () => {
    const v = clamp(state.settings.fontSize + 1, 13, 26)
    body.querySelector('#fs-value').textContent = v
    commit({ fontSize: v })
  })
  body.querySelectorAll('[data-lh]').forEach((btn) =>
    btn.addEventListener('click', () => {
      body.querySelectorAll('[data-lh]').forEach((b) => b.setAttribute('aria-pressed', 'false'))
      btn.setAttribute('aria-pressed', 'true')
      commit({ lineHeight: Number(btn.dataset.lh) })
    })
  )
  body.querySelectorAll('[data-font]').forEach((btn) =>
    btn.addEventListener('click', () => {
      body.querySelectorAll('[data-font]').forEach((b) => b.setAttribute('aria-pressed', 'false'))
      btn.setAttribute('aria-pressed', 'true')
      commit({ fontFamily: btn.dataset.font })
    })
  )
  body.querySelectorAll('[data-theme]').forEach((btn) =>
    btn.addEventListener('click', () => {
      body.querySelectorAll('[data-theme]').forEach((b) => b.setAttribute('aria-pressed', 'false'))
      btn.setAttribute('aria-pressed', 'true')
      commit({ theme: btn.dataset.theme })
    })
  )
  body.querySelectorAll('[data-mode]').forEach((btn) =>
    btn.addEventListener('click', () => {
      body.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', 'false'))
      btn.setAttribute('aria-pressed', 'true')
      commit({ pageMode: btn.dataset.mode })
    })
  )
  body.querySelectorAll('[data-indent]').forEach((btn) =>
    btn.addEventListener('click', () => {
      body.querySelectorAll('[data-indent]').forEach((b) => b.setAttribute('aria-pressed', 'false'))
      btn.setAttribute('aria-pressed', 'true')
      commit({ paragraphIndent: btn.dataset.indent === '1' })
    })
  )
}

/* ---------------- 历史 ---------------- */
async function startHistory() {
  const mountedRoot = rootEl
  const id = await addHistory({
    bookId: state.book.id,
    title: state.book.title,
    chapterIndex: state.chapterIndex,
    startedAt: Date.now()
  })
  if (rootEl === mountedRoot) state.historyId = id
  else await db.readingHistory.update(id, { endedAt: Date.now() })
}

async function endHistory() {
  const id = state.historyId
  state.historyId = null
  if (id) await db.readingHistory.update(id, { endedAt: Date.now() })
}

let hintTimer = 0
function showChapterHint(text, autoHide = 0) {
  const el = rootEl?.querySelector('#chapter-hint')
  if (!el) return
  el.textContent = text
  el.classList.add('show')
  clearTimeout(hintTimer)
  if (autoHide) hintTimer = setTimeout(() => el.classList.remove('show'), autoHide)
}
function hideChapterHint() {
  const el = rootEl?.querySelector('#chapter-hint')
  if (!el) return
  clearTimeout(hintTimer)
  el.classList.remove('show')
}

function debounce(fn, wait) {
  let t
  return (...args) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...args), wait)
  }
}

async function teardown() {
  chapterRequest?.controller.abort()
  chapterRequest = null
  routeSignal = null
  clearTimeout(state.saveTimer)
  hideChapterHint()
  const saving = Promise.allSettled([saveNow(), endHistory()])
  cleanupFns.forEach((fn) => fn())
  cleanupFns = []
  state.paginator?.destroy()
  state.paginator = null
  rootEl?.remove()
  rootEl = null
  state.book = null
  state.chapter = null
  await saving
}
