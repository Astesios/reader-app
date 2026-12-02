import { icon } from '../ui/icons.js'
import { esc, fmtPercent } from '../ui/dom.js'
import { toast } from '../ui/feedback.js'
import { navigate } from '../app/router.js'
import { listSources, saveBook, putChapters, getBook, uid, now } from '../storage/repo.js'
import { SourceEngine } from '../sources/engine.js'
import { db } from '../storage/db.js'
import { pickCover } from '../reader/cover.js'

const state = {
  keyword: '',
  sources: [],
  selected: new Set(),
  running: false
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
  const body = view.querySelector('#search-body')
  body.innerHTML = `<div class="search-loading"><span class="spinner"></span>正在搜索 ${sources.length} 个书源…</div>`

  const groups = []
  const errors = []
  const queue = [...sources]
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (queue.length) {
      const source = queue.shift()
      const engine = new SourceEngine(source)
      try {
        const res = await engine.search(keyword)
        if (res.items.length) groups.push({ source, items: res.items, diagnostics: res.diagnostics })
      } catch (err) {
        errors.push({ source, message: err.message })
      }
      paintResults(body, groups, errors)
    }
  })
  await Promise.all(workers)
  state.running = false
  paintResults(body, groups, errors, true)
}

function paintResults(body, groups, errors, done = false) {
  const total = groups.reduce((n, g) => n + g.items.length, 0)
  body.innerHTML = `
    ${total ? '' : done ? `<div class="empty">${icon('search')}<p>没有找到结果。<br />换一个书源或关键词试试。</p></div>` : ''}
    ${groups
      .map(
        (g) => `<section class="result-group">
          <div class="result-group-head"><span>${esc(g.source.name)}</span><span>${g.items.length}</span></div>
          ${g.items
            .map(
              (item, i) => `<button class="result-row" data-group="${groups.indexOf(g)}" data-i="${i}">
                <span class="result-cover" style="background:${esc(pickCover(item.name))}">
                  <span>${esc(String(item.name).slice(0, 2))}</span>
                </span>
                <span class="result-main">
                  <span class="result-title">${esc(item.name)}</span>
                  <span class="result-sub">${esc(item.author || '佚名')}${item.kind ? ` · ${esc(item.kind)}` : ''}</span>
                  <span class="result-sub">${esc(item.lastChapter || '')}</span>
                </span>
                <span class="result-mark">加入书架</span>
              </button>`
            )
            .join('')}
        </section>`
      )
      .join('')}
    ${
      errors.length
        ? `<section class="result-errors">
            <div class="result-group-head"><span>未能完成的源</span><span>${errors.length}</span></div>
            ${errors
              .map(
                (e) => `<div class="result-error"><b>${esc(e.source.name)}</b><span>${esc(e.message)}</span></div>`
              )
              .join('')}
          </section>`
        : ''
    }
  `

  body.querySelectorAll('.result-row').forEach((row) => {
    row.addEventListener('click', async () => {
      const group = groups[Number(row.dataset.group)]
      const item = group.items[Number(row.dataset.i)]
      if (!group || !item) return
      row.classList.add('busy')
      try {
        const book = await addToShelf(group.source, item)
        toast(`《${book.title}》已加入书架`)
        navigate(`/book/${book.id}`)
      } catch (err) {
        toast(err.message)
      } finally {
        row.classList.remove('busy')
      }
    })
  })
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
  await saveBook(book)
  await putChapters(
    id,
    toc.chapters.map((c) => ({ title: c.title, content: '', url: c.url, source: 'source' }))
  )
  return book
}
