import { icon } from '../ui/icons.js'
import { esc } from '../ui/dom.js'
import { toast } from '../ui/feedback.js'
import { currentPath, navigate, onRoute } from '../app/router.js'
import { listSources, saveBook, putChapters, uid, now } from '../storage/repo.js'
import { SourceEngine } from '../sources/engine.js'
import { assertRequestActive } from '../sources/fetcher.js'
import { bookCandidate, loadSourceCatalog, mergeBookCandidates, normalizeAuthor, recoverBook, sameBook } from '../sources/bookSources.js'
import { resultPosition, searchRank, searchText } from '../sources/searchResults.js'
import { db } from '../storage/db.js'
import { pickCover } from '../reader/cover.js'

const SEARCH_CONCURRENCY = 8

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

  const sources = (await listSources()).filter((source) => source.enabled !== false)
  if (!view.isConnected || currentPath() !== '/search') return
  const selected = new Set(sources.filter((source) => source.searchUrl).map((source) => source.id))
  let active
  const cancelSearch = () => active?.controller.abort()
  const unsubscribe = onRoute((path) => {
    if (path === '/search') return
    cancelSearch()
    window.removeEventListener('pagehide', cancelSearch)
    unsubscribe()
  })
  window.addEventListener('pagehide', cancelSearch, { once: true })

  view.querySelector('#search-back').addEventListener('click', () => navigate('/shelf'))
  view.querySelector('#search-cancel').addEventListener('click', () => navigate('/shelf'))
  const input = view.querySelector('#search-input')
  input.focus()
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return
    const keyword = input.value.trim()
    if (!keyword) return
    const enabled = sources.filter((source) => selected.has(source.id))
    if (!enabled.length) return toast('先选择至少一个书源')
    const signature = JSON.stringify([keyword, enabled.map((source) => source.id)])
    if (active?.signature === signature) return
    cancelSearch()
    const session = { controller: new AbortController(), signature }
    active = session
    runSearch(view, keyword, enabled, session.controller.signal).catch((error) => {
      if (!session.controller.signal.aborted && currentPath() === '/search') toast(error.message)
    }).finally(() => {
      if (active === session) session.signature = null
    })
  })
  paintSourceChips(view, sources, selected)
}

function paintSourceChips(view, sources, selected) {
  const box = view.querySelector('#search-sources')
  if (!sources.length) {
    box.innerHTML = `<div class="search-hint-row">还没有书源，<button id="go-sources">去导入</button></div>`
    box.querySelector('#go-sources')?.addEventListener('click', () => navigate('/sources'))
    return
  }
  box.innerHTML = `
    <span class="chips-label">书源</span>
    <div class="chips">
      ${sources
        .map(
          (s) => `<button class="chip" data-id="${esc(s.id)}" aria-pressed="${selected.has(s.id)}">${esc(s.name)}</button>`
        )
        .join('')}
    </div>
  `
  box.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const id = chip.dataset.id
      if (selected.has(id)) selected.delete(id)
      else selected.add(id)
      chip.setAttribute('aria-pressed', String(selected.has(id)))
    })
  })
}

async function runSearch(view, keyword, sources, signal) {
  const search = { results: new Map(), ordered: [], done: 0, failed: 0, firstFailure: '', total: sources.length }
  const query = searchText(keyword)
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
    if (!row || row.classList.contains('busy') || signal.aborted) return
    const entry = search.results.get(row.dataset.key)
    if (!entry) return
    row.classList.add('busy')
    try {
      const book = await addToShelf(entry.source, entry.item, {
        getCandidates: () => entry.candidates,
        sources,
        signal,
        onFallback: () => toast('原书源不可用，正在查找其他来源…')
      })
      toast(`《${book.title}》已加入书架`)
      if (!signal.aborted && currentPath() === '/search') navigate(`/book/${book.id}`)
    } catch (err) {
      if (!signal.aborted) toast(err.message)
    } finally {
      row.classList.remove('busy')
    }
  })

  let nextSource = 0
  const workers = Array.from({ length: Math.min(SEARCH_CONCURRENCY, sources.length) }, async () => {
    while (!signal.aborted && nextSource < sources.length) {
      const source = sources[nextSource++]
      try {
        const response = await new SourceEngine(source).search(keyword, { signal })
        if (signal.aborted) return
        insertResults(list, source, response.items, search, query)
      } catch (error) {
        if (signal.aborted) return
        search.failed++
        search.firstFailure ||= `${source.name}：${error.message}`
        console.warn(`[search] ${source.name}: ${error.message}`)
      }
      search.done++
      updateStatus(statusText, statusBox, search)
    }
  })

  await Promise.all(workers)
  if (signal.aborted) return
  updateStatus(statusText, statusBox, search, true)
  if (!search.results.size) {
    const empty = body.querySelector('#search-empty')
    if (search.firstFailure) {
      empty.querySelector('p').textContent = search.failed === search.total
        ? search.firstFailure
        : `部分书源失败，例如 ${search.firstFailure}`
    }
    empty.hidden = false
  }
}

/** 每批结果到达时插入对应名次，避免等待最慢的书源。 */
function insertResults(list, source, items, search, query) {
  for (const item of items) {
    const rank = searchRank(query, item)
    const author = normalizeAuthor(item.author)
    const key = author ? JSON.stringify([rank.title, author]) : JSON.stringify([rank.title, source.id, item.bookUrl])
    const candidate = bookCandidate(source, item)
    const existing = search.results.get(key)
    if (existing) {
      if (sameBook(existing.item, item)) {
        existing.candidates = mergeBookCandidates(existing.candidates, [candidate])
        const count = existing.candidates.length
        if (count > 1) existing.label.textContent = `${existing.source.name} · ${count} 个来源`
      }
      continue
    }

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
        <span class="result-sub" data-source-label>${esc(source.name)}</span>
      </span>
      <span class="result-mark">加入书架</span>
    `
    search.results.set(key, { item, source, candidates: [candidate], label: row.querySelector('[data-source-label]') })
    const position = resultPosition(search.ordered, rank)
    search.ordered.splice(position, 0, rank)
    list.insertBefore(row, list.children[position] || null)
  }
}

function updateStatus(textEl, box, search, finished = false) {
  const count = search.results.size
  if (finished) {
    box.classList.add('is-done')
    box.querySelector('.spinner')?.remove()
    const failed = search.failed ? ` · ${search.failed} 个源失败` : ''
    textEl.textContent = count ? `共 ${count} 本${failed}` : `没有找到结果${failed}`
    return
  }
  textEl.textContent = `已找到 ${count} 本 · ${search.done}/${search.total} 个书源`
}

export async function addToShelf(source, item, { getCandidates = () => [], sources, signal, onFallback } = {}) {
  const primary = bookCandidate(source, item)
  const candidateList = () => mergeBookCandidates([primary], getCandidates())
  const identity = { title: item.name, author: item.author }
  const sameShelfBook = (book) => Boolean(book.sourceId) && (
    (book.sourceId === source.id && book.bookUrl === item.bookUrl) ||
    sameBook({ title: book.sourceMatchTitle || book.title, author: book.sourceMatchAuthor || book.author }, identity)
  )
  const findExisting = () => db.books.filter(sameShelfBook).first()
  const attachCandidates = async (existing, candidates) => {
    const sourceCandidates = mergeBookCandidates(existing.sourceCandidates || [], candidates)
    await db.books.update(existing.id, { sourceCandidates })
    return { ...existing, sourceCandidates }
  }

  const existing = await findExisting()
  assertRequestActive(signal)
  if (existing) return db.transaction('rw', db.books, async () => {
    const current = await db.books.get(existing.id)
    if (!current) throw new Error('这本书已从书架移除')
    return attachCandidates(current, candidateList())
  })

  let selected = primary
  let catalog, recovered
  try {
    catalog = await loadSourceCatalog(source, primary, { signal })
  } catch (error) {
    assertRequestActive(signal)
    recovered = await recoverBook(identity, {
      candidates: candidateList(), excluded: [source.id], sources, signal, onFallback,
      attempt: async (alternate, candidate, requestSignal) => ({
        catalog: await loadSourceCatalog(alternate, candidate, { expected: identity, signal: requestSignal })
      })
    })
    if (!recovered) throw new Error(`${error.message}，未找到可用的同书来源`)
    selected = recovered.candidate
    catalog = recovered.catalog
  }
  assertRequestActive(signal)

  const { book: info, chapters } = catalog
  const id = uid('book')
  const stamp = now()
  const book = {
    id,
    title: info.name || item.name,
    author: info.author || item.author || '佚名',
    intro: info.intro || item.intro || '',
    kind: info.kind || item.kind || '',
    cover: info.coverUrl || item.coverUrl || null,
    coverBg: pickCover((info.name || item.name) + (item.author || '')),
    status: 'reading',
    progress: 0,
    currentChapter: 0,
    currentChapterTitle: chapters[0].title,
    totalChapters: chapters.length,
    toc: chapters.map(({ index, title, url }) => ({ index, title, url })),
    sourceId: selected.sourceId,
    bookUrl: selected.bookUrl,
    sourceMatchTitle: item.name,
    sourceMatchAuthor: normalizeAuthor(item.author) ? item.author : info.author,
    sourceCandidates: mergeBookCandidates(recovered?.candidates || [], candidateList()),
    origin: 'source',
    createdAt: stamp,
    updatedAt: stamp,
    lastReadAt: stamp
  }
  return db.transaction('rw', db.books, db.chapters, async () => {
    const concurrent = await findExisting()
    assertRequestActive(signal)
    if (concurrent) return attachCandidates(concurrent, book.sourceCandidates)
    await saveBook(book)
    await putChapters(id, chapters.map(({ title, url }) => ({ title, content: '', url, source: 'source' })))
    assertRequestActive(signal)
    return book
  })
}
