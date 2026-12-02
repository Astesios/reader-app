import { icon } from '../ui/icons.js'
import { esc, fmtDuration, fmtRelative } from '../ui/dom.js'
import { navigate } from '../app/router.js'
import { db } from '../storage/db.js'
import { totalReadingMs } from '../storage/repo.js'

export function renderHistoryShell() {
  return `
    <div class="page page-enter" style="padding-bottom:24px">
      <header class="page-head">
        <div class="head-copy">
          <h1>阅读</h1>
          <p class="head-sub">你读过的，都在这里</p>
        </div>
      </header>
      <div id="history-stats"></div>
      <section style="margin-top:26px">
        <div class="section-head"><h2>最近阅读</h2></div>
        <div id="history-list" style="margin-top:8px"></div>
      </section>
    </div>
  `
}

export async function mountHistory(root) {
  const rows = await db.readingHistory.orderBy('startedAt').reverse().limit(40).toArray()
  const books = await db.books.toArray()
  const bookMap = new Map(books.map((b) => [b.id, b]))
  const total = await totalReadingMs()
  const chaptersRead = new Set(rows.map((r) => `${r.bookId}:${r.chapterIndex}`)).size

  root.querySelector('#history-stats').innerHTML = `
    <div class="stat-card">
      <div class="stat-cell"><div class="stat-num">${total ? fmtDuration(total) : '0 分钟'}</div><div class="stat-label">累计阅读</div></div>
      <div class="stat-cell"><div class="stat-num">${books.length}</div><div class="stat-label">在架书籍</div></div>
      <div class="stat-cell"><div class="stat-num">${chaptersRead}</div><div class="stat-label">读过的章节</div></div>
    </div>
  `

  const list = root.querySelector('#history-list')
  if (!rows.length) {
    list.innerHTML = `<div class="empty">${icon('clock')}<p>还没有阅读记录。<br />打开一本书，从第一页开始。</p></div>`
    return
  }
  list.innerHTML = rows
    .map((r) => {
      const book = bookMap.get(r.bookId)
      if (!book) return ''
      return `<button class="history-row" data-book="${esc(book.id)}">
        <span class="mini-cover" style="background:${esc(book.coverBg || '#5d6a84')}"></span>
        <span class="history-main">
          <span class="history-title">${esc(book.title)}</span>
          <span class="history-sub">${esc(book.currentChapterTitle || '')} · ${Math.round((book.progress || 0) * 100)}%</span>
        </span>
        <span class="history-time">${fmtRelative(r.startedAt)}</span>
      </button>`
    })
    .join('')
  list.querySelectorAll('[data-book]').forEach((btn) =>
    btn.addEventListener('click', () => navigate(`/read/${btn.dataset.book}`))
  )
}
