import { icon } from '../ui/icons.js'
import { esc, fmtPercent } from '../ui/dom.js'
import { toast, openSheet, confirmSheet } from '../ui/feedback.js'
import { navigate } from '../app/router.js'
import { getBook, getProgress, deleteBook, listBookmarks, removeBookmark } from '../storage/repo.js'

export async function renderDetail(view, { id }) {
  const book = await getBook(id)
  if (!book) {
    view.innerHTML = `<div class="empty" style="padding-top:120px">${icon('info')}<p>这本书不在书架里了。</p></div>`
    return
  }
  const progress = await getProgress(id)
  const bookmarks = await listBookmarks(id)
  const chapters = book.toc || []
  const pct = progress?.percent ?? book.progress ?? 0

  view.innerHTML = `
    <div class="detail-page page-enter" style="padding-bottom:40px">
      <header class="detail-top">
        <button class="icon-btn ghost" id="detail-back" aria-label="返回">${icon('arrowLeft')}</button>
        <span class="detail-top-title">书籍详情</span>
        <button class="icon-btn ghost" id="detail-more" aria-label="更多">${icon('more')}</button>
      </header>

      <div class="detail-hero">
        <div class="detail-cover" style="background:${esc(book.coverBg || 'linear-gradient(158deg,#4a5f52,#7f9484)')}">
          <span class="cover-brand">YUEJIAN · READ</span>
          <span class="cover-title">${esc(book.title)}</span>
          <span class="cover-author">${esc(book.author || '')}</span>
          ${book.cover ? `<img src="${esc(book.cover)}" alt="" />` : ''}
        </div>
        <div class="detail-info">
          <h1>${esc(book.title)}</h1>
          <p class="detail-author">${esc(book.author || '佚名')}${book.kind ? ` · ${esc(book.kind)}` : ''}</p>
          <p class="detail-meta">${fmtPercent(pct)} 已读 · ${book.totalChapters || chapters.length || 0} 章</p>
          <button class="primary-btn" id="detail-read">${icon('play')}<span>${pct > 0 ? '继续阅读' : '开始阅读'}</span></button>
        </div>
      </div>

      <section class="detail-section">
        <h2>简介</h2>
        <p class="detail-intro">${esc(book.intro || '这本书还没有简介。它来自本地导入或书源缓存，所有内容都保存在这台设备上。')}</p>
      </section>

      <section class="detail-section">
        <div class="section-head">
          <h2>目录</h2>
          <button class="more" id="detail-toc-all"><span>共 ${chapters.length || 0} 章</span>${icon('chevronRight')}</button>
        </div>
        <div class="detail-toc">
          ${chapters
            .slice(0, 8)
            .map(
              (c) => `<button class="toc-item" data-chapter="${c.index}">
                <span class="toc-index">${c.index + 1}</span>
                <span class="toc-title">${esc(c.title)}</span>
              </button>`
            )
            .join('') || '<p class="detail-empty">还没有目录</p>'}
        </div>
      </section>

      <section class="detail-section">
        <h2>书签</h2>
        <div class="detail-bookmarks">
          ${
            bookmarks.length
              ? bookmarks
                  .map(
                    (b) => `<button class="bookmark-row" data-bm="${b.id}" data-c="${b.chapterIndex ?? 0}">
                      <span class="bookmark-mark">${icon('bookmark')}</span>
                      <span class="bookmark-main">
                        <span class="bookmark-title">${esc(b.chapterTitle || '')}</span>
                        <span class="bookmark-desc">${esc(b.excerpt || '')}</span>
                      </span>
                      <span class="bookmark-del" data-del="${b.id}">${icon('x')}</span>
                    </button>`
                  )
                  .join('')
              : '<p class="detail-empty">还没有书签。阅读时点右上角的书签按钮添加。</p>'
          }
        </div>
      </section>
    </div>
  `

  view.querySelector('#detail-back').addEventListener('click', () => history.length > 1 ? history.back() : navigate('/shelf'))
  view.querySelector('#detail-read').addEventListener('click', () => navigate(`/read/${book.id}`))
  view.querySelector('#detail-more').addEventListener('click', () =>
    openBookMenu(book, view)
  )
  view.querySelector('#detail-toc-all').addEventListener('click', () => openChapterList(book, view))
  view.querySelectorAll('[data-chapter]').forEach((btn) =>
    btn.addEventListener('click', () => navigate(`/read/${book.id}?c=${btn.dataset.chapter}`))
  )
  view.querySelectorAll('[data-bm]').forEach((btn) =>
    btn.addEventListener('click', () => navigate(`/read/${book.id}?c=${btn.dataset.c}`))
  )
  view.querySelectorAll('[data-del]').forEach((el) =>
    el.addEventListener('click', async (e) => {
      e.stopPropagation()
      await removeBookmark(Number(el.dataset.del))
      toast('书签已删除')
      renderDetail(view, { id })
    })
  )
}

function openBookMenu(book, view) {
  const body = document.createElement('div')
  body.innerHTML = `
    <button class="sheet-row" data-act="delete"><span class="row-icon">${icon('trash')}</span>
      <span class="row-main"><span class="row-title">从书架删除</span><span class="row-desc">同时删除缓存的章节与进度</span></span>
    </button>
    <button class="sheet-row" data-act="info"><span class="row-icon">${icon('info')}</span>
      <span class="row-main"><span class="row-title">书籍信息</span><span class="row-desc">${esc(book.origin === 'demo' ? '示例书' : '本地导入')} · ${esc(book.fileName || '无源文件')}</span></span>
    </button>
  `
  const { close } = openSheet({ title: book.title, body })
  body.querySelector('[data-act="delete"]').addEventListener('click', async () => {
    close()
    const ok = await confirmSheet({ title: '删除书籍', message: `《${book.title}》将从本机移除，包括缓存的章节、进度与书签。此操作不可撤销。`, confirmText: '删除', danger: true })
    if (!ok) return
    await deleteBook(book.id)
    toast('已删除')
    navigate('/shelf', { replace: true })
  })
  body.querySelector('[data-act="info"]').addEventListener('click', () => {
    close()
    toast('所有数据仅保存在本机')
  })
}

async function openChapterList(book, view) {
  const chapters = book.toc || []
  const body = document.createElement('div')
  body.innerHTML = chapters.length
    ? `<div class="toc-list">${chapters
        .map(
          (c) => `<button class="toc-item" data-go="${c.index}">
            <span class="toc-index">${c.index + 1}</span><span class="toc-title">${esc(c.title)}</span>
          </button>`
        )
        .join('')}</div>`
    : '<p class="detail-empty">还没有目录</p>'
  const { close } = openSheet({ title: '目录', subtitle: `${chapters.length} 章`, body })
  body.querySelectorAll('[data-go]').forEach((btn) =>
    btn.addEventListener('click', () => {
      close()
      navigate(`/read/${book.id}?c=${btn.dataset.go}`)
    })
  )
}
