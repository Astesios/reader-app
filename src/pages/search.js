import { icon } from '../ui/icons.js'
import { esc } from '../ui/dom.js'
import { toast } from '../ui/feedback.js'
import { navigate } from '../app/router.js'
import { listSources, saveBook, putChapters, uid, now } from '../storage/repo.js'
import { SourceEngine } from '../sources/engine.js'
import { db } from '../storage/db.js'
import { pickCover } from '../reader/cover.js'

const state = {
  keyword: '',
  sources: [],
  selected: new Set(),
  running: false,
  results: new Map(), // key -> { item, source }
  seen: new Set(),
  done: 0,
  failed: 0,
  firstFailure: '',
  total: 0
}

export async function renderSearch(view) {
  view.innerHTML = `
    <div class="search-page page-enter">
      <header class="search-top">
        <button class="icon-btn ghost" id="search-back" aria-label="返回">${icon('arrowLeft')}</button>
        <label class="search" style="flex:1">
          ${icon('search')}
          <input id="search-input" placeholder="搜索书名、作者" autocomplete="off" enterkeyhint="search" />
        </label>
        <button class="search-cancel" id="search-cancel">取消</button>
      </header>
      <div class="search-sources" id="search-sources"></div>
      <div class="search-body" id="search-body">
        <div class="empty">${icon('search')}<p>输入书名或作者，从已启用的书源中搜索。</p></div>
      </div>
    </div>
  `

  view.querySelector('#search-back').addEventListener('click', () => navigate('/shelf'))
  view.querySelector('#search-cancel').addEventListener('click', () => navigate('/shelf'))
  const input = view.querySelector('#search-input')
  input.focus()
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch(view, input.value.trim())
  })

  state.sources = (await listSources()).filter((s) => s.enabled !== false)
  state.selected = new Set(state.sources.filter((s) => s.searchUrl).map((s) => s.id))
  paintSourceChips(view)
}

function paintSourceChips(view) {
  const box = view.querySelector('#search-sources')
  if (!state.sources.length) {
    box.innerHTML = `<div class="search-hint-row">还没有书源，<button id="go-sources">去导入</button></div>`
    box.querySelector('#go-sources')?.addEventListener('click', () => navigate('/sources'))
    return
  }
  box.innerHTML = `
    <span class="chips-label">书源</span>
    <div class="chips">
      ${state.sources
        .map(
          (s) => `<button class="chip" data-id="${esc(s.id)}" aria-pressed="${state.selected.has(s.id)}">${esc(s.name)}</button>`
        )
        .join('')}
    </div>
  `
  box.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const id = chip.dataset.id
      if (state.selected.has(id)) state.selected.delete(id)
      else state.selected.add(id)
      chip.setAttribute('aria-pressed', String(state.selected.has(id)))
    })
  })
}

async function runSearch(view, keyword) {
  if (!keyword || state.running) return
  state.keyword = keyword
  const sources = state.sources.filter((s) => state.selected.has(s.id))
  if (!sources.length) return toast('先选择至少一个书源')

  state.running = true
  state.results.clear()
  state.seen.clear()
  state.done = 0
  state.failed = 0
  state.firstFailure = ''
  state.total = sources.length

  const body = view.querySelector('#search-body')
  body.innerHTML = `
    <div class="result-status" id="result-status">
      <span class="spinner"></span><span id="status-text">正在搜索 ${sources.length} 个书源…</span>
    </div>
    <div class="result-list" id="result-list"></div>
    <div class="empty" id="search-empty" hidden>
      ${icon('search')}<p>没有找到结果。<br />换一个书源或关键词试试。</p>
    </div>
  `
  const list = body.querySelector('#result-list')
  const statusText = body.querySelector('#status-text')
  const statusBox = body.querySelector('#result-status')

  list.addEventListener('click', async (event) => {
    const row = event.target.closest('.result-row')
    if (!row) return
    const entry = state.results.get(row.dataset.key)
    if (!entry) return
    row.classList.add('busy')
    try {
      const book = await addToShelf(entry.source, entry.item)
      toast(`《${book.title}》已加入书架`)
      navigate(`/book/${book.id}`)
    } catch (err) {
      toast(err.message)
    } finally {
      row.classList.remove('busy')
    }
  })

  const queue = [...sources]
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      const source = queue.shift()
      try {
        const res = await new SourceEngine(source).search(keyword)
        appendResults(list, source, res.items)
      } catch (err) {
        state.failed++
        state.firstFailure ||= `${source.name}：${err.message}`
        console.warn(`[search] ${source.name}: ${err.message}`)
      } finally {
        state.done++
        updateStatus(statusText, statusBox, false)
      }
    }
  })

  await Promise.all(workers)
  state.running = false
  updateStatus(statusText, statusBox, true)
  if (!state.results.size) {
    const empty = body.querySelector('#search-empty')
    if (state.firstFailure) {
      empty.querySelector('p').textContent = state.failed === state.total
        ? state.firstFailure
        : `部分书源失败，例如 ${state.firstFailure}`
    }
    empty.hidden = false
  }
}

/** 每搜到一本就追加一行，不等全部完成 */
function appendResults(list, source, items) {
  const frag = document.createDocumentFragment()
  for (const item of items) {
    const key = `${item.name}|${item.author || ''}`
    if (state.seen.has(key)) continue
    state.seen.add(key)
    state.results.set(key, { item, source })

    const row = document.createElement('button')
    row.className = 'result-row'
    row.dataset.key = key
    row.innerHTML = `
      <span class="result-cover" style="background:${esc(pickCover(item.name))}">
        <span>${esc(String(item.name).slice(0, 2))}</span>
      </span>
      <span class="result-main">
        <span class="result-title">${esc(item.name)}</span>
        <span class="result-sub">${esc(item.author || '佚名')}${item.kind ? ` · ${esc(item.kind)}` : ''}</span>
        <span class="result-sub">${esc(source.name)}</span>
      </span>
      <span class="result-mark">加入书架</span>
    `
    frag.appendChild(row)
  }
  if (frag.childNodes.length) list.appendChild(frag)
}

function updateStatus(textEl, box, finished) {
  const count = state.results.size
  if (finished) {
    box.classList.add('is-done')
    box.querySelector('.spinner')?.remove()
    const failed = state.failed ? ` · ${state.failed} 个源失败` : ''
    textEl.textContent = count ? `共 ${count} 本${failed}` : `没有找到结果${failed}`
    return
  }
  textEl.textContent = `已找到 ${count} 本 · ${state.done}/${state.total} 个书源`
}

export async function addToShelf(source, item) {
  const existing = await db.books.where('title').equals(item.name).first()
  if (existing && existing.sourceId === source.id) {
    return existing
  }
  const engine = new SourceEngine(source)
  const info = await engine.bookInfo(item.bookUrl)
  const toc = await engine.toc(info.book.tocUrl || item.bookUrl)
  const id = uid('book')
  const stamp = now()
  const book = {
    id,
    title: info.book.name || item.name,
    author: info.book.author || item.author || '佚名',
    intro: info.book.intro || item.intro || '',
    kind: info.book.kind || item.kind || '',
    cover: info.book.coverUrl || item.coverUrl || null,
    coverBg: pickCover((info.book.name || item.name) + (item.author || '')),
    status: 'reading',
    progress: 0,
    currentChapter: 0,
    currentChapterTitle: toc.chapters[0]?.title || '第一章',
    totalChapters: toc.chapters.length,
    toc: toc.chapters.map((c) => ({ index: c.index, title: c.title, url: c.url })),
    sourceId: source.id,
    bookUrl: item.bookUrl,
    origin: 'source',
    createdAt: stamp,
    updatedAt: stamp,
    lastReadAt: stamp
  }
  await db.transaction('rw', db.books, db.chapters, async () => {
    await saveBook(book)
    await putChapters(
      id,
      toc.chapters.map((c) => ({ title: c.title, content: '', url: c.url, source: 'source' }))
    )
  })
  return book
}
