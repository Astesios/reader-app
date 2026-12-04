/**
 * 书源规则引擎 —— 兼容「阅读」(Legado) 书源规则子集
 *
 * 规则语法（与 Legado AnalyzeRule 对齐）：
 *   默认      CSS 选择器（Jsoup 语法经转换后交给 querySelector）
 *   @css:     CSS 选择器
 *   @xpath:   XPath（document.evaluate）
 *   @json:    JSONPath（. 与 [] 的常用子集）
 *   @regex:   正则表达式
 *   ##       正则替换，形如 ##pattern##replacement
 *   后缀      @text @html @href @src @title @content
 *   索引      !0 !-1（列表取项）
 *   组合      && 取全部，|| 取第一个非空
 *   @js:      不执行（禁止第三方脚本），抛出 UnsupportedRuleError 并给出诊断
 */

export class UnsupportedRuleError extends Error {
  constructor(rule, reason) {
    super(reason || '该规则使用了 JavaScript，阅间不执行第三方书源脚本')
    this.name = 'UnsupportedRuleError'
    this.rule = rule
  }
}

export class RuleError extends Error {
  constructor(rule, message) {
    super(message)
    this.name = 'RuleError'
    this.rule = rule
  }
}

const ATTRS = new Set(['text', 'html', 'href', 'src', 'title', 'content', 'ownText', 'outerHtml'])

/** 把 Jsoup 风格选择器转换为 querySelector 可用的 CSS */
export function jsoupToCss(selector) {
  let s = String(selector || '').trim()
  if (!s) return ''
  // class.xxx / id.xxx / tag.xxx 前缀
  s = s.replace(/(^|[\s>+~,(])class\./g, '$1.')
  s = s.replace(/(^|[\s>+~,(])id\./g, '$1#')
  // tag.div → div
  s = s.replace(/(^|[\s>+~,(])tag\./g, '$1')
  // 去掉 Jsoup 的 :eq(n) 之类（交给索引处理）
  s = s.replace(/:eq\((\d+)\)/g, '')
  return s
}

/** 解析单条规则字符串 */
export function parseRule(raw) {
  const rule = String(raw ?? '').trim()
  if (!rule) return { kind: 'none', selector: '', attr: null, replace: null, index: null }
  let rest = rule
  let replace = null
  const reMatch = /##([\s\S]*)$/.exec(rest)
  if (reMatch) {
    const parts = reMatch[1].split('##')
    replace = { pattern: parts[0] || '', replacement: parts[1] ?? '' }
    rest = rest.slice(0, reMatch.index)
  }
  let index = null
  const idx = /!(-?\d+)$/.exec(rest)
  if (idx) {
    index = Number(idx[1])
    rest = rest.slice(0, idx.index)
  }
  let kind = 'css'
  const m = /^@(css|xpath|json|regex|js)\s*:?/i.exec(rest)
  if (m) {
    kind = m[1].toLowerCase()
    rest = rest.slice(m[0].length)
  } else if (/^\$/.test(rest.trim())) {
    // Legado 里 JSON 规则常直接写 $.xxx / $..xxx，未标注 @json
    kind = 'json'
  }
  let attr = null
  const am = /@(text|html|href|src|title|content|ownText|outerHtml)\s*$/i.exec(rest)
  if (am) {
    attr = am[1]
    rest = rest.slice(0, am.index)
  }
  const selector = kind === 'css' ? jsoupToCss(rest) : rest.trim()
  return { kind, selector, attr, replace, index, raw: rule }
}

export function applyReplace(value, replace) {
  if (!replace || !replace.pattern) return value
  try {
    const re = new RegExp(replace.pattern, 'g')
    return String(value).replace(re, replace.replacement)
  } catch {
    return value
  }
}

/* ---------------- HTML ---------------- */
function parseHtml(input) {
  if (input instanceof DOMParser) return input
  if (input && typeof input === 'object' && input.nodeType === 9) return input
  return new DOMParser().parseFromString(String(input || ''), 'text/html')
}

function cssSelect(root, selector) {
  try {
    return [...root.querySelectorAll(selector)]
  } catch {
    return []
  }
}

function xpathSelect(root, selector) {
  try {
    const doc = root.ownerDocument || root
    const result = doc.evaluate(selector, root, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null)
    const list = []
    for (let i = 0; i < result.snapshotLength; i++) list.push(result.snapshotItem(i))
    return list
  } catch {
    return []
  }
}

function regexSelect(text, pattern) {
  try {
    const re = new RegExp(pattern, 'g')
    const out = []
    let m
    while ((m = re.exec(String(text))) && out.length < 200) {
      out.push(m[1] ?? m[0])
      if (m.index === re.lastIndex) re.lastIndex++
    }
    return out
  } catch {
    return []
  }
}

/** 元素取值 */
export function nodeValue(node, attr) {
  if (node == null) return ''
  if (typeof node === 'string') return node
  if (node.nodeType === 2) return node.nodeValue || ''
  if (node.nodeType === 3) return node.nodeValue || ''
  const el = node
  switch (attr) {
    case 'text':
    case null:
      return (el.textContent || '').trim()
    case 'ownText':
      return [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join('').trim()
    case 'html':
      return el.innerHTML || ''
    case 'outerHtml':
      return el.outerHTML || ''
    case 'href':
      return el.getAttribute('href') || el.getAttribute('data-href') || ''
    case 'src':
      return el.getAttribute('src') || el.getAttribute('data-src') || el.getAttribute('data-original') || ''
    case 'title':
      return el.getAttribute('title') || ''
    case 'content':
      return el.getAttribute('content') || ''
    default:
      return el.getAttribute?.(attr) || (el.textContent || '').trim()
  }
}

/* ---------------- JSON ---------------- */
function deepFind(node, key, out = []) {
  if (node == null || out.length > 500) return out
  if (Array.isArray(node)) {
    for (const item of node) deepFind(item, key, out)
  } else if (typeof node === 'object') {
    if (key in node) out.push(node[key])
    for (const value of Object.values(node)) deepFind(value, key, out)
  }
  return out
}

export function jsonPath(data, path) {
  const p = String(path || '').trim()
  if (!p || p === '$') return data
  // 支持 $..key 递归下降（只取第一个结果，调用方可用 selectAll）
  const recursive = /^\$\.\.([\w$]+)$/.exec(p)
  if (recursive) {
    const found = deepFind(data, recursive[1])
    return found.length ? found[0] : null
  }
  const segs = p
    .replace(/^\$\.?/, '')
    .replace(/\[(\d+)\]/g, '.$1')
    .replace(/\[['"]([^'"]+)['"]\]/g, '.$1')
    .split('.')
    .filter(Boolean)
  let cur = data
  for (const seg of segs) {
    if (cur == null) return null
    if (seg === '*') return cur
    cur = cur[seg]
  }
  return cur
}

function jsonSelect(data, path) {
  if (typeof data === 'string' && /^\s*[\[{]/.test(data)) data = JSON.parse(data)
  const p = String(path || '').trim()

  // $..key[*] / $..key：递归下降
  const rec = /^\$\.\.([\w$]+)(\[\*\])?$/.exec(p)
  if (rec) {
    const found = deepFind(data, rec[1])
    if (rec[2]) return found.flatMap((v) => (Array.isArray(v) ? v : [v]))
    return found
  }

  // $.obj.* ：对象的每个值
  if (/\.\*$/.test(p)) {
    const value = jsonPath(data, p.replace(/\.\*$/, ''))
    if (value == null) return []
    return Array.isArray(value) ? value : Object.values(value)
  }

  const arraySeg = /\[\*\]/.exec(p)
  if (arraySeg) {
    const before = p.slice(0, arraySeg.index)
    const after = p.slice(arraySeg.index + 3)
    const arr = jsonPath(data, before)
    if (!Array.isArray(arr)) return []
    if (!after) return arr
    return arr.map((item) => jsonPath(item, after)).filter((v) => v != null)
  }
  const value = jsonPath(data, p)
  if (value == null) return []
  return [value]
}

/* ---------------- 求值 ---------------- */
/**
 * @param {string|Document|object} input  HTML 字符串 / Document / JSON 对象
 * @param {string} rule 规则
 * @param {{baseUrl?:string}} ctx
 * @returns {string}
 */
export function getString(input, rule, ctx = {}) {
  const values = getList(input, rule, ctx)
  if (!values.length) return ''
  const v = values[0]
  return typeof v === 'string' ? applyReplace(v, parseRule(rule).replace) : String(v ?? '')
}

/** 返回字符串数组 */
export function getList(input, rule, ctx = {}) {
  const parsed = parseRule(rule)
  if (parsed.kind === 'none') return []
  if (parsed.kind === 'js') throw new UnsupportedRuleError(rule)

  // && / || 组合
  if (rule.includes('&&') || rule.includes('||')) {
    const joiner = rule.includes('&&') ? '&&' : '||'
    const parts = rule.split(joiner).map((s) => s.trim()).filter(Boolean)
    const results = []
    for (const part of parts) {
      const vals = getList(input, part, ctx)
      if (joiner === '&&') results.push(...vals)
      else if (vals.length) return vals
    }
    return results
  }

  let values = []
  if (parsed.kind === 'json') {
    values = jsonSelect(input, parsed.selector)
  } else if (parsed.kind === 'xpath') {
    const doc = parseHtml(input)
    values = xpathSelect(doc, parsed.selector).map((n) => nodeValue(n, parsed.attr || 'text'))
  } else if (parsed.kind === 'regex') {
    const text = typeof input === 'string' ? input : parseHtml(input).documentElement?.innerHTML || ''
    values = regexSelect(text, parsed.selector).map((s) => (parsed.attr ? s : s))
  } else {
    const doc = parseHtml(input)
    const nodes = cssSelect(doc, jsoupToCss(parsed.selector))
    values = nodes.map((n) => nodeValue(n, parsed.attr || 'text'))
  }

  if (parsed.index != null) {
    const i = parsed.index < 0 ? values.length + parsed.index : parsed.index
    values = values[i] != null ? [values[i]] : []
  }

  return values
    .map((v) => (typeof v === 'string' ? v.trim() : v))
    .filter((v) => v !== '' && v != null)
    .map((v) => (typeof v === 'string' ? applyReplace(v, parsed.replace) : v))
}

/** 取列表元素（保持节点，供字段规则相对求值） */
export function getElements(input, rule) {
  const parsed = parseRule(rule)
  if (parsed.kind === 'js') throw new UnsupportedRuleError(rule)
  if (parsed.kind === 'json') {
    return jsonSelect(input, parsed.selector)
  }
  const doc = parseHtml(input)
  if (parsed.kind === 'xpath') {
    const nodes = xpathSelect(doc, parsed.selector)
    if (parsed.index != null) {
      const i = parsed.index < 0 ? nodes.length + parsed.index : parsed.index
      return nodes[i] ? [nodes[i]] : []
    }
    return nodes
  }
  let nodes
  if (parsed.kind === 'regex') {
    const text = typeof input === 'string' ? input : doc.documentElement?.innerHTML || ''
    nodes = regexSelect(text, parsed.selector)
  } else {
    nodes = cssSelect(doc, jsoupToCss(parsed.selector))
  }
  if (parsed.index != null) {
    const i = parsed.index < 0 ? nodes.length + parsed.index : parsed.index
    return nodes[i] ? [nodes[i]] : []
  }
  return nodes
}

/** 把相对 URL 转为绝对 URL */
export function absoluteUrl(url, base) {
  if (!url) return ''
  try {
    return new URL(url, base || location.href).href
  } catch {
    return url
  }
}
