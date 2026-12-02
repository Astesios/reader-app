import { icon } from '../ui/icons.js'
import { esc, fmtPercent } from '../ui/dom.js'
import { toast, openSheet, pickFile } from '../ui/feedback.js'
import { loadBooks, state, sortBooks, continueBook } from '../app/store.js'
import { navigate } from '../app/router.js'
import { deleteBook, libraryStats } from '../storage/repo.js'
import { importBookFile } from '../reader/importer.js'
import { fmtBytes } from '../ui/dom.js'

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'reading', label: '在读' },
  { key: 'finished', label: '已读完' }
]

const SORTS = [
  { key: 'recent', label: '最近阅读' },
  { key: 'added', label: '最近添加' },
  { key: 'title', label: '按书名' }
]

export function renderShelf() {
  return `
      <div class="page shelf-page page-enter">
        <header class="shelf-head">
          <div>
            <p class="shelf-eyebrow">Your Reading Space</p>
            <h1 class="shelf-title">书架</h1>
            <p class="shelf-sub">把喜欢的故事，慢慢读完。</p>
          </div>
          <button class="btn-round-add" id="btn-add" aria-label="添加书籍">
            ${icon('plus')}
          </button>
        </header>

        <button class="search shelf-search" id="search-entry" aria-label="搜索书名、作者">
          ${icon('search')}
          <span style="flex:1;text-align:left;font-size:16px;color:#b6b2a9">搜索书名、作者</span>
          <span class="search-hint">${icon('command')}</span>
        </button>

        <div id="continue-slot"></div>

        <section class="shelf-library">
          <div class="section-head">
            <h2>我的藏书</h2>
            <button class="more" id="sort-btn">
              <span id="sort-label">最近阅读</span>
              ${icon('chevronDown')}
            </button>
          </div>
          <div class="pills" id="filters">
            ${FILTERS.map(
              (f) =>
                `<button class="pill" data-filter="${f.key}" aria-pressed="${f.key === state.filter}">${esc(f.label)}</button>`
            ).join('')}
          </div>
          <div class="shelf-grid" id="book-grid"></div>
        </section>
      </div>
  `
}

export async function mountShelf(root) {
  await loadBooks()
  paintContinue(root)
  paintGrid(root)

  root.querySelector('#sort-btn').addEventListener('click', () => openSortSheet(root))
  root.querySelector('#search-entry').addEventListener('click', () => navigate('/search'))
  root.querySelector('#btn-add').addEventListener('click', () => openAddSheet(root))

  root.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.filter = btn.dataset.filter
      root.querySelectorAll('[data-filter]').forEach((b) =>
        b.setAttribute('aria-pressed', String(b.dataset.filter === state.filter))
      )
      await loadBooks()
      paintGrid(root)
      paintContinue(root)
    })
  })
}

function paintContinue(root) {
  const slot = root.querySelector('#continue-slot')
  const book = continueBook(state.books)
  if (!book) {
    slot.innerHTML = ''
    return
  }
  const pct = Math.min(1, Math.max(0, book.progress || 0))
  slot.innerHTML = `
    <button class="continue-card" data-book="${esc(book.id)}">
      <span class="deco"><i></i><i></i><i></i><i></i></span>
      <span class="continue-label">Continue Reading</span>
      <span class="continue-title"><span>在故事里，</span><br /><span>找到自己的时间。</span></span>
      <span class="continue-book">${esc(book.title)} · ${esc(book.currentChapterTitle || '从第一章开始')}</span>
      <span class="continue-foot">
        <span class="continue-track"><i style="width:${(pct * 100).toFixed(1)}%"></i></span>
        <span class="continue-pct">${fmtPercent(pct)} 已读</span>
      </span>
    </button>
  `
  slot.querySelector('.continue-card').addEventListener('click', () => navigate(`/read/${book.id}`))
}

function paintGrid(root) {
  const grid = root.querySelector('#book-grid')
  const books = sortBooks(state.books, state.sort)
  if (!books.length) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1">
      ${icon('shelf')}
      <p>书架还是空的。<br />点右上角的加号，导入一本 TXT 或 EPUB。</p>
    </div>`
    return
  }
  grid.innerHTML = books
    .map(
      (b) => `<button class="book-card" data-book="${esc(b.id)}">
        ${coverMarkup(b)}
        <div class="book-name">${esc(b.title)}</div>
        <div class="book-meta">${fmtPercent(b.progress || 0)}<span class="dot">·</span>${esc(b.author || '佚名')}</div>
      </button>`
    )
    .join('')

  grid.querySelectorAll('.book-card').forEach((card) => {
    card.addEventListener('click', () => navigate(`/book/${card.dataset.book}`))
    let timer
    card.addEventListener('pointerdown', () => {
      timer = setTimeout(() => openBookActions(card.dataset.book, root), 550)
    })
    ;['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) =>
      card.addEventListener(ev, () => clearTimeout(timer))
    )
  })
}

function coverMarkup(book) {
  const bg = book.coverBg || 'linear-gradient(158deg,#4a5f52,#7f9484)'
  return `<div class="cover" style="--cover-bg:${esc(bg)};background:${esc(bg)}">
    <span class="cover-brand">YUEJIAN · READ</span>
    <span class="cover-title">${esc(book.title)}</span>
    <span class="cover-author">${esc(book.author || '')}</span>
    ${book.cover ? `<img src="${esc(book.cover)}" alt="" loading="lazy" />` : ''}
  </div>`
}

function openSortSheet(root) {
  const body = document.createElement('div')
  body.innerHTML = SORTS.map(
    (s) => `<button class="sheet-row" data-sort="${s.key}">
      <span class="row-main"><span class="row-title">${esc(s.label)}</span></span>
      <span class="row-end">${state.sort === s.key ? icon('check') : ''}</span>
    </button>`
  ).join('')
  const { close } = openSheet({ title: '排序方式', body })
  body.querySelectorAll('[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sort = btn.dataset.sort
      root.querySelector('#sort-label').textContent = SORTS.find((s) => s.key === state.sort).label
      paintGrid(root)
      close()
    })
  })
}

function openAddSheet(root) {
  const body = document.createElement('div')
  body.innerHTML = `
    <button class="sheet-row" data-act="file">
      <span class="row-icon">${icon('upload')}</span>
      <span class="row-main"><span class="row-title">从本地导入</span><span class="row-desc">支持 TXT 与 EPUB，导入后可离线阅读</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
    <button class="sheet-row" data-act="source">
      <span class="row-icon">${icon('globe')}</span>
      <span class="row-main"><span class="row-title">从书源查找</span><span class="row-desc">搜索书名，加入书架并缓存章节</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
    <button class="sheet-row" data-act="qrcode">
      <span class="row-icon">${icon('qr')}</span>
      <span class="row-main"><span class="row-title">扫描书源二维码</span><span class="row-desc">从相册识别或调用相机</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
    <button class="sheet-row" data-act="paste">
      <span class="row-icon">${icon('file')}</span>
      <span class="row-main"><span class="row-title">粘贴文本导入</span><span class="row-desc">从剪贴板读取，自动分章</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
  `
  const { close } = openSheet({ title: '添加书籍', subtitle: '所有内容都会保存在本机', body })

  body.querySelector('[data-act="file"]').addEventListener('click', async () => {
    close()
    const files = await pickFile({ accept: '.txt,.epub,text/plain,application/epub+zip' })
    if (!files.length) return
    for (const file of files) {
      try {
        const book = await importBookFile(file)
        toast(`《${book.title}》已加入书架`)
      } catch (err) {
        toast(`导入失败：${err.message}`)
      }
    }
    await loadBooks()
    paintGrid(root)
    paintContinue(root)
  })

  body.querySelector('[data-act="source"]').addEventListener('click', () => {
    close()
    navigate('/sources')
  })
  body.querySelector('[data-act="qrcode"]').addEventListener('click', () => {
    close()
    navigate('/sources?import=qrcode')
  })
  body.querySelector('[data-act="paste"]').addEventListener('click', async () => {
    close()
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) return toast('剪贴板为空')
      const { importPlainText } = await import('../reader/importer.js')
      const book = await importPlainText(text, '剪贴板导入')
      toast(`《${book.title}》已加入书架`)
      await loadBooks()
      paintGrid(root)
      paintContinue(root)
    } catch (err) {
      toast(`读取剪贴板失败：${err.message}`)
    }
  })
}

function openBookActions(bookId, root) {
  const book = state.books.find((b) => b.id === bookId)
  if (!book) return
  const body = document.createElement('div')
  body.innerHTML = `
    <div class="sheet-row" style="border-bottom:0;padding-top:0">
      <span class="row-icon" style="width:52px;height:52px;border-radius:12px">${icon('bookmark')}</span>
      <span class="row-main"><span class="row-title">${esc(book.title)}</span><span class="row-desc">${esc(book.author || '佚名')} · ${fmtPercent(book.progress || 0)}</span></span>
    </div>
    <button class="sheet-row" data-act="read"><span class="row-main"><span class="row-title">继续阅读</span></span>${icon('chevronRight')}</button>
    <button class="sheet-row" data-act="detail"><span class="row-main"><span class="row-title">书籍详情与目录</span></span>${icon('chevronRight')}</button>
    <button class="sheet-row" data-act="delete" style="color:#9a5a4a"><span class="row-main"><span class="row-title">从书架移除</span></span>${icon('trash')}</button>
  `
  const { close } = openSheet({ title: book.title, body })
  body.querySelector('[data-act="read"]').addEventListener('click', () => {
    close()
    navigate(`/read/${book.id}`)
  })
  body.querySelector('[data-act="detail"]').addEventListener('click', () => {
    close()
    navigate(`/book/${book.id}`)
  })
  body.querySelector('[data-act="delete"]').addEventListener('click', async () => {
    close()
    await deleteBook(book.id)
    await loadBooks()
    paintGrid(root)
    paintContinue(root)
    toast('已从书架移除')
  })
}
