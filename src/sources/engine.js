import { getList, getString, getElements, absoluteUrl } from './rules.js'
import { fetchText, FetchError, rateLimiter, sniffCharset, decodeBuffer } from './fetcher.js'
import { validateSource, findJsRules } from './schema.js'

/**
 * 书源执行引擎：搜索 → 详情 → 目录 → 正文。
 * 规则完全按 Legado 书源字段执行；@js: 规则会被跳过并记录诊断。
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

  buildUrl(template, vars = {}) {
    let url = String(template || '')
    url = url.replace(/\{\{\s*(key|searchKey|page)\s*\}\}/g, (_, name) => {
      const v = vars[name === 'searchKey' ? 'key' : name]
      return encodeURIComponent(v ?? '')
    })
    url = url.replace(/\{\{\s*([^}]+)\s*\}\}/g, (_, expr) => {
      throw new Error(`searchUrl 使用了不支持的模板表达式 {{${expr}}}（需要 JS 执行）`)
    })
    return url
  }

  /** Legado 允许 searchUrl 后面接 ,{"method":"POST",...} 选项 */
  splitOptions(raw) {
    const idx = String(raw).indexOf(',{')
    if (idx === -1) return { url: raw, options: null }
    try {
      return { url: raw.slice(0, idx), options: JSON.parse(raw.slice(idx + 1)) }
    } catch {
      return { url: raw, options: null }
    }
  }

  /** 搜索 */
  async search(keyword, { page = 1 } = {}) {
    this.diagnostics = []
    if (!this.source.searchUrl) throw new Error('该书源没有配置 searchUrl')
    const { url: rawUrl, options } = this.splitOptions(this.source.searchUrl)
    if (/^\s*@js\s*:/i.test(rawUrl) || /^\s*<js>/i.test(rawUrl)) {
      throw new Error('该源搜索使用 JavaScript 规则，纯前端无法执行')
    }
    if (options?.method && String(options.method).toUpperCase() !== 'GET') {
      throw new Error(`该源使用 ${options.method} 搜索请求，纯前端暂不支持`)
    }
    // 相对路径（如 /search/?keyword=）必须拼上书源站点，否则会打到本站导致 404
    const url = absoluteUrl(this.buildUrl(rawUrl, { key: keyword, page }), this.source.url)
    await this.limit()
    let html
    try {
      html = await fetchText(url, { headers: this.headers() })
    } catch (err) {
      this.log('searchUrl', err, this.source.searchUrl)
      throw err
    }
    const rule = this.source.ruleSearch || {}
    const items = []
    let elements = []
    try {
      elements = getElements(html, rule.bookList || '')
    } catch (err) {
      this.log('ruleSearch.bookList', err, rule.bookList)
      throw new Error(`书籍列表规则执行失败：${err.message}`)
    }
    for (const el of elements.slice(0, 60)) {
      const item = { sourceId: this.source.id, sourceName: this.source.name }
      for (const field of ['name', 'author', 'kind', 'wordCount', 'lastChapter', 'intro', 'coverUrl', 'bookUrl']) {
        const value = this.field(el, rule[field], `ruleSearch.${field}`)
        item[field] = value
      }
      if (!item.name) continue
      item.bookUrl = absoluteUrl(item.bookUrl, url)
      item.coverUrl = absoluteUrl(item.coverUrl, url)
      items.push(item)
    }
    return { url, items, diagnostics: [...this.diagnostics] }
  }

  /** 书籍详情 */
  async bookInfo(bookUrl) {
    this.diagnostics = []
    const rule = this.source.ruleBookInfo || {}
    let html
    try {
      await this.limit()
      html = await fetchText(bookUrl, { headers: this.headers() })
    } catch (err) {
      this.log('bookInfo', err, bookUrl)
      throw err
    }
    const book = {}
    for (const field of ['name', 'author', 'kind', 'lastChapter', 'intro', 'coverUrl', 'tocUrl', 'wordCount']) {
      book[field] = this.field(html, rule[field], `ruleBookInfo.${field}`)
    }
    book.tocUrl = absoluteUrl(book.tocUrl || bookUrl, bookUrl)
    book.coverUrl = absoluteUrl(book.coverUrl, bookUrl)
    book.bookUrl = bookUrl
    book.sourceId = this.source.id
    return { book, diagnostics: [...this.diagnostics] }
  }

  /** 目录 */
  async toc(tocUrl) {
    this.diagnostics = []
    const rule = this.source.ruleToc || {}
    let html
    try {
      await this.limit()
      html = await fetchText(tocUrl, { headers: this.headers() })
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
    elements.forEach((el, i) => {
      const title = this.field(el, rule.chapterName || '@text', 'ruleToc.chapterName')
      const url = absoluteUrl(this.field(el, rule.chapterUrl || '@href', 'ruleToc.chapterUrl'), tocUrl)
      if (title || url) chapters.push({ index: i, title: title || `第 ${i + 1} 章`, url })
    })
    return { chapters, diagnostics: [...this.diagnostics] }
  }

  /** 正文（支持 nextContentUrl 分页拼接） */
  async content(chapterUrl, { maxPages = 5 } = {}) {
    this.diagnostics = []
    const rule = this.source.ruleContent || {}
    if (/@js\s*:/i.test(rule.content || '')) {
      throw new Error('该书的正文规则使用 JavaScript，阅间不执行第三方脚本')
    }
    let url = chapterUrl
    const parts = []
    const seen = new Set()
    for (let page = 0; page < maxPages; page++) {
      if (!url || seen.has(url)) break
      seen.add(url)
      let html
      try {
        await this.limit()
        html = await fetchText(url, { headers: this.headers() })
      } catch (err) {
        this.log('content', err, url)
        if (page === 0) throw err
        break
      }
      let raw = ''
      try {
        raw = getString(html, rule.content || 'body', {})
      } catch (err) {
        this.log('ruleContent.content', err, rule.content)
        throw new Error(`正文规则执行失败：${err.message}`)
      }
      parts.push(cleanContent(raw, rule.replaceRegex))
      if (!rule.nextContentUrl) break
      let next = ''
      try {
        next = getString(html, rule.nextContentUrl, {})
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
      return getString(input, rule, {})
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
