/**
 * 分页排版引擎（Web 版 Legado ReadView 思路）
 *
 * 使用 CSS 多列把章节正文按视口高度切成一页页：
 *   - 列宽 = 可视内容宽度 W，列间距 = 0
 *   - 容器 scrollWidth / W ≈ 总页数
 *   - 翻页 = transform: translateX(-page * W)
 *
 * 位置恢复采用「字符偏移 ↔ 页」双向映射：
 *   - 用 Range 测量偏移处字符的横向坐标，换算成页号
 *   - 用 caretRangeFromPoint 取某页中点的字符，换算成偏移
 */
export class Paginator {
  constructor({ viewport, content, onPageChange }) {
    this.viewport = viewport
    this.content = content
    this.onPageChange = onPageChange || (() => {})
    this.page = 0
    this.pages = 1
    this.width = 0
    this.height = 0
    this._textMap = null
    this._raf = 0
    this._mode = 'page'
  }

  measure() {
    const rect = this.viewport.getBoundingClientRect()
    this.width = rect.width
    this.height = rect.height
    this.left = rect.left
    return rect
  }

  layout({ mode = 'page', keepOffset = null } = {}) {
    this._mode = mode
    this.measure()
    if (mode === 'scroll') {
      this.content.classList.add('is-scroll')
      this.content.style.transform = ''
      this.content.style.columnWidth = ''
      this.pages = 1
      if (keepOffset != null) this.scrollToOffset(keepOffset)
      return { pages: 1, page: 0 }
    }
    this.content.classList.remove('is-scroll')
    const W = this.width
    this.content.style.columnWidth = `${W}px`
    this.content.style.columnGap = '0px'
    this.content.style.width = `${W}px`
    this.content.style.height = `${this.height}px`
    this.content.style.columnFill = 'auto'
    // 强制重排后读取 scrollWidth
    void this.content.offsetWidth
    this.pages = Math.max(1, Math.round(this.content.scrollWidth / Math.max(1, W)))
    const offset = keepOffset != null ? keepOffset : this.offsetOfPage(this.page)
    this.page = Math.min(this.pages - 1, Math.max(0, this.pageOfOffset(offset)))
    this.applyPage(this.page, false)
    return { pages: this.pages, page: this.page }
  }

  applyPage(page, animate = true) {
    this.page = Math.min(this.pages - 1, Math.max(0, page))
    this.content.style.transition = animate ? 'transform .26s cubic-bezier(.22,.61,.36,1)' : 'none'
    this.content.style.transform = `translate3d(${-this.page * this.width}px, 0, 0)`
    this.onPageChange({ page: this.page, pages: this.pages })
  }

  next() {
    if (this.page < this.pages - 1) {
      this.applyPage(this.page + 1)
      return true
    }
    return false
  }

  prev() {
    if (this.page > 0) {
      this.applyPage(this.page - 1)
      return true
    }
    return false
  }

  /** 给翻页手势用：跟手位移 */
  drag(dx) {
    const x = -this.page * this.width + dx
    this.content.style.transition = 'none'
    this.content.style.transform = `translate3d(${x}px, 0, 0)`
  }

  settle(dx, velocity = 0) {
    const threshold = this.width * 0.22
    if (dx < -threshold || velocity < -0.45) {
      if (this.page < this.pages - 1) return this.applyPage(this.page + 1)
    } else if (dx > threshold || velocity > 0.45) {
      if (this.page > 0) return this.applyPage(this.page - 1)
    }
    this.applyPage(this.page)
  }

  /** ---------- 文本偏移 ---------- */
  buildTextMap() {
    const root = this.content
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT
        const parent = node.parentElement
        if (!parent) return NodeFilter.FILTER_REJECT
        const tag = parent.tagName
        if (tag === 'SCRIPT' || tag === 'STYLE') return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_ACCEPT
      }
    })
    const nodes = []
    let total = 0
    let n
    while ((n = walker.nextNode())) {
      nodes.push({ node: n, start: total, end: total + n.nodeValue.length })
      total += n.nodeValue.length
    }
    this._textMap = { nodes, total }
    return this._textMap
  }

  rangeAt(offset) {
    if (!this._textMap) this.buildTextMap()
    const { nodes } = this._textMap
    if (!nodes.length) return null
    const clamped = Math.max(0, Math.min(offset, this._textMap.total - 1))
    let lo = 0
    let hi = nodes.length - 1
    let target = nodes[0]
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const item = nodes[mid]
      if (clamped < item.start) hi = mid - 1
      else if (clamped >= item.end) lo = mid + 1
      else {
        target = item
        break
      }
    }
    const range = document.createRange()
    range.setStart(target.node, Math.min(target.node.nodeValue.length, clamped - target.start))
    range.setEnd(target.node, Math.min(target.node.nodeValue.length, clamped - target.start + 1))
    return range
  }

  pageOfOffset(offset) {
    if (this._mode === 'scroll') return 0
    const range = this.rangeAt(offset)
    if (!range) return 0
    const rect = range.getBoundingClientRect()
    if (!rect || (rect.width === 0 && rect.height === 0 && rect.left === 0)) return 0
    const rel = rect.left - this.left
    return Math.min(this.pages - 1, Math.max(0, Math.floor(rel / Math.max(1, this.width))))
  }

  offsetOfPage(page) {
    if (this._mode === 'scroll') {
      return this.offsetOfScroll()
    }
    const x = this.left + page * this.width + Math.min(24, this.width * 0.3)
    const y = this.viewport.getBoundingClientRect().top + 30
    const range = this.rangeFromPoint(x, y)
    if (!range) return 0
    return this.offsetOfRange(range)
  }

  rangeFromPoint(x, y) {
    if (document.caretRangeFromPoint) {
      return document.caretRangeFromPoint(x, y)
    }
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y)
      if (!pos) return null
      const r = document.createRange()
      r.setStart(pos.offsetNode, pos.offset)
      r.collapse(true)
      return r
    }
    return null
  }

  offsetOfRange(range) {
    if (!this._textMap) this.buildTextMap()
    const { nodes } = this._textMap
    const node = range.startContainer
    const offset = range.startOffset
    for (const item of nodes) {
      if (item.node === node) return item.start + offset
    }
    // 元素节点：退化为范围起点的最近文本节点
    if (node.nodeType === 1) {
      const first = node.querySelector?.('p, span, div')
      if (first) return this.offsetOfRange(
        (() => {
          const r = document.createRange()
          r.setStart(first, 0)
          return r
        })()
      )
    }
    return 0
  }

  scrollToOffset(offset) {
    const range = this.rangeAt(offset)
    if (!range) return
    const rect = range.getBoundingClientRect()
    const base = this.viewport.getBoundingClientRect()
    this.viewport.scrollTop += rect.top - base.top - 24
  }

  offsetOfScroll() {
    const base = this.viewport.getBoundingClientRect()
    const probe = this.rangeFromPoint(base.left + 24, base.top + 30)
    return probe ? this.offsetOfRange(probe) : 0
  }

  destroy() {
    cancelAnimationFrame(this._raf)
    this.content.style.transform = ''
    this.content.style.width = ''
    this.content.style.height = ''
    this.content.style.columnWidth = ''
    this.content.classList.remove('is-scroll')
  }
}

export function estimateGlobalPercent({ chapterIndex, chapterPages, page, totalChapters }) {
  const chapters = Math.max(1, totalChapters)
  const within = chapterPages > 0 ? (page + 1) / chapterPages : 0
  return Math.min(1, (chapterIndex + within) / chapters)
}
