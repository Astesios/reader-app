import { getString, getElements, absoluteUrl, RuleError } from './rules.js'
import { assertRequestActive, rateLimiter } from './fetcher.js'
import { requestSource } from './sourceRequest.js'
import { prepareSearchRequest } from './searchRequest.js'
import { validateSource, findJsRules } from './schema.js'

/**
 * 书源执行引擎：搜索 → 详情 → 目录 → 正文。
 * 按已支持的 Legado 书源字段执行并记录不兼容的规则。
 */
export class SourceEngine {
  constructor(source) {
    this.source = source
    this.limit = rateLimiter(350)
    this.diagnostics = []
  }

  log(field, error, rule) {
    this.diagnostics.push({
      field,
      rule: rule || '',
      message: error?.message || String(error),
      kind: error?.name || 'Error'
    })
  }

  headers() {
    const h = { ...(this.source.header || {}) }
    // 纯前端不能伪造 Referer / Cookie，显式剔除以免被浏览器拒绝
    for (const key of Object.keys(h)) {
      if (/^(referer|origin|cookie|host)$/i.test(key)) delete h[key]
    }
    return h
  }

  /** 搜索 */
  async search(keyword, { page = 1, signal, timeout = 10000 } = {}) {
    this.diagnostics = []
    let html, url
    try {
      const request = prepareSearchRequest(this.source, keyword, page, this.headers())
      await this.limit()
      const response = await requestSource(request.url, { ...request.options, timeout, signal })
      html = response.text
      url = response.url
    } catch (err) {
      this.log('searchUrl', err, this.source.searchUrl)
      throw err
    }
    const rule = this.source.ruleSearch || {}
    const items = []
    let elements = []
    try {
      if (!rule.bookList) throw new RuleError('', '书源缺少搜索结果列表规则')
      elements = getElements(html, rule.bookList)
    } catch (err) {
      this.log('ruleSearch.bookList', err, rule.bookList)
      throw new Error(`书籍列表规则执行失败：${err.message}`)
    }
    let invalidLinks = 0
    for (const el of elements.slice(0, 60)) {
      const item = { sourceId: this.source.id, sourceName: this.source.name }
      for (const field of ['name', 'author', 'kind', 'wordCount', 'lastChapter', 'intro', 'coverUrl', 'bookUrl']) {
        const value = this.field(el, rule[field], `ruleSearch.${field}`)
        item[field] = value
      }
      if (!item.name) continue
      item.bookUrl = absoluteUrl(item.bookUrl, url)
      if (!item.bookUrl) {
        invalidLinks++
        continue
      }
      item.coverUrl = absoluteUrl(item.coverUrl, url)
      items.push(item)
    }
    if (invalidLinks) {
      const reason = this.diagnostics.find((item) => item.field === 'ruleSearch.bookUrl')?.message
      const error = new RuleError(rule.bookUrl, `找到 ${invalidLinks} 条书籍，但详情链接无效${reason ? `：${reason}` : ''}`)
      this.log('ruleSearch.bookUrl', error, rule.bookUrl)
      if (!items.length) throw error
    }
    return { url, items, diagnostics: [...this.diagnostics] }
  }

  /** 书籍详情 */
  async bookInfo(bookUrl, { signal, timeout } = {}) {
    this.diagnostics = []
    const rule = this.source.ruleBookInfo || {}
    bookUrl = absoluteUrl(bookUrl)
    if (!bookUrl) throw new RuleError(rule.tocUrl, '书源未提供有效的书籍详情链接')
    let html
    try {
      await this.limit()
      const response = await requestSource(bookUrl, { headers: this.headers(), signal, timeout })
      html = response.text
      bookUrl = response.url
    } catch (err) {
      this.log('bookInfo', err, bookUrl)
      throw err
    }
    const book = {}
    for (const field of ['name', 'author', 'kind', 'lastChapter', 'intro', 'coverUrl', 'tocUrl', 'wordCount']) {
      book[field] = this.field(html, rule[field], `ruleBookInfo.${field}`)
    }
    book.tocUrl = absoluteUrl(book.tocUrl, bookUrl) || bookUrl
    book.coverUrl = absoluteUrl(book.coverUrl, bookUrl)
    book.bookUrl = bookUrl
    book.sourceId = this.source.id
    return { book, diagnostics: [...this.diagnostics] }
  }

  /** 目录 */
  async toc(tocUrl, { signal, timeout } = {}) {
    this.diagnostics = []
    const rule = this.source.ruleToc || {}
    let html
    try {
      await this.limit()
      const response = await requestSource(tocUrl, { headers: this.headers(), signal, timeout })
      html = response.text
      tocUrl = response.url
    } catch (err) {
      this.log('toc', err, tocUrl)
      throw err
    }
    const chapters = []
    let elements = []
    try {
      elements = getElements(html, rule.chapterList || '')
    } catch (err) {
      this.log('ruleToc.chapterList', err, rule.chapterList)
      throw new Error(`目录规则执行失败：${err.message}`)
    }
    if (!elements.length) {
      throw new RuleError(rule.chapterList, `「${this.source.name}」的章节列表规则在目录页未匹配到章节`)
    }
    for (const el of elements) {
      const url = absoluteUrl(this.field(el, rule.chapterUrl || '@href', 'ruleToc.chapterUrl'), tocUrl)
      if (!url) continue
      const title = this.field(el, rule.chapterName || '@text', 'ruleToc.chapterName') ||
        (el?.nodeType === 1 ? el.textContent.trim() : '')
      const index = chapters.length
      chapters.push({ index, title: title || `第 ${index + 1} 章`, url })
    }
    if (!chapters.length) {
      const detail = this.diagnostics.at(-1)?.message
      throw new RuleError(rule.chapterUrl || rule.chapterList,
        `「${this.source.name}」匹配到 ${elements.length} 条目录项，但未提取到有效的章节链接${detail ? `：${detail}` : ''}`)
    }
    return { chapters, diagnostics: [...this.diagnostics] }
  }

  /** 正文（支持 nextContentUrl 分页拼接） */
  async content(chapterUrl, { maxPages = 5, signal, timeout } = {}) {
    this.diagnostics = []
    const rule = this.source.ruleContent || {}
    let url = chapterUrl
    const parts = []
    const seen = new Set()
    for (let page = 0; page < maxPages; page++) {
      if (!url || seen.has(url)) break
      seen.add(url)
      let html
      try {
        await this.limit()
        const response = await requestSource(url, { headers: this.headers(), signal, timeout })
        html = response.text
        url = response.url
        seen.add(url)
      } catch (err) {
        this.log('content', err, url)
        assertRequestActive(signal)
        if (page === 0) throw err
        break
      }
      let raw = ''
      try {
        raw = getString(html, rule.content || 'body')
      } catch (err) {
        this.log('ruleContent.content', err, rule.content)
        throw new Error(`正文规则执行失败：${err.message}`)
      }
      parts.push(cleanContent(raw, rule.replaceRegex))
      if (!rule.nextContentUrl) break
      let next = ''
      try {
        next = getString(html, rule.nextContentUrl)
      } catch (err) {
        this.log('ruleContent.nextContentUrl', err, rule.nextContentUrl)
        break
      }
      url = next ? absoluteUrl(next, url) : ''
    }
    const text = parts.join('\n').trim()
    if (!text) throw new Error('没有取到正文（可能规则不匹配，或被站点拦截）')
    return { text, url: chapterUrl, diagnostics: [...this.diagnostics] }
  }

  field(input, rule, fieldName) {
    if (!rule) return ''
    try {
      return getString(input, rule)
    } catch (err) {
      this.log(fieldName, err, rule)
      return ''
    }
  }
}

/** 正文清洗：HTML → 段落文本，并应用 Legado 的 ## 替换链 */
export function cleanContent(raw, replaceRegex) {
  let text = String(raw || '')
  let html = text
  if (/<[a-z][\s\S]*>/i.test(html)) {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    doc.querySelectorAll('script, style, iframe').forEach((n) => n.remove())
    doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'))
    doc.querySelectorAll('p, div, section, li, h1, h2, h3, h4').forEach((n) => {
      n.append('\n')
    })
    text = doc.body?.textContent || ''
  }
  // 实体解码由 DOMParser 完成；纯文本时手动处理常见实体
  if (text === raw) {
    text = text
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
  }
  text = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')

  if (replaceRegex) {
    const pairs = String(replaceRegex).split('##').filter((s) => s !== '')
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      try {
        text = text.replace(new RegExp(pairs[i], 'g'), pairs[i + 1])
      } catch {
        /* 忽略非法正则 */
      }
    }
  }
  return text
}

export function engineFor(source) {
  return new SourceEngine(source)
}

export function sourceSpeedReport(source) {
  const issues = validateSource(source)
  const js = findJsRules(source)
  return { issues, js }
}
