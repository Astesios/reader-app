function interpolate(template, vars, encode) {
  return String(template).replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, expression) => {
    const key = expression === 'searchKey' ? 'key' : expression
    if (!Object.hasOwn(vars, key)) {
      throw new Error(`搜索使用了不支持的模板表达式 {{${expression}}}`)
    }
    return encode(String(vars[key]))
  })
}

export function prepareSearchRequest(source, keyword, page, sourceHeaders) {
  const raw = String(source.searchUrl || '')
  if (!raw.trim()) throw new Error('该书源没有配置 searchUrl')
  if (/^\s*(?:@js\s*:|<js>)/i.test(raw)) throw new Error('该书源搜索使用 JavaScript 规则')

  const optionsStart = raw.search(/,\s*\{/)
  const template = optionsStart === -1 ? raw : raw.slice(0, optionsStart)
  let options = {}
  if (optionsStart !== -1) {
    try {
      options = JSON.parse(raw.slice(optionsStart + 1))
    } catch {
      throw new Error('书源搜索请求选项不是有效的 JSON')
    }
  }
  if (options.js || options.webView) throw new Error('该书源搜索需要 JavaScript 或 WebView')
  const method = String(options.method || 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'POST') throw new Error(`该书源搜索使用了不支持的 ${method} 方法`)

  const vars = { key: keyword, page }
  const url = new URL(interpolate(template.trim(), vars, encodeURIComponent), source.url).href
  const headers = new Headers(sourceHeaders)
  const optionHeaders = typeof options.headers === 'string' ? JSON.parse(options.headers) : options.headers
  for (const [key, value] of Object.entries(optionHeaders || {})) {
    if (!/^(referer|origin|cookie|host)$/i.test(key)) headers.set(key, value)
  }

  let body = null
  if (method === 'POST' && options.body != null) {
    const templateBody = typeof options.body === 'string' ? options.body : JSON.stringify(options.body)
    const json = /\bjson\b/i.test(headers.get('content-type') || '') || /^\s*[\[{]/.test(templateBody)
    body = json
      ? interpolate(templateBody, vars, (value) => JSON.stringify(value).slice(1, -1))
      : interpolate(templateBody, vars, encodeURIComponent)
    if (!headers.has('content-type')) {
      headers.set('content-type', json ? 'application/json' : 'application/x-www-form-urlencoded;charset=UTF-8')
    }
  }
  return { url, options: { method, headers: Object.fromEntries(headers), body, encoding: options.charset } }
}
