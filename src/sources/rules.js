import { hasUnsupportedScript, splitRuleTransform, transformRuleValue } from './ruleTransforms.js'

/**
 * 书源规则引擎 —— 兼容「阅读」(Legado) 书源规则子集
 *
 * 规则语法（与 Legado AnalyzeRule 对齐）：
 *   默认      CSS 选择器（兼容常见 Jsoup 写法）
 *   //、.//   XPath 选择器
 *   @css:     CSS 选择器
 *   @xpath:   XPath（document.evaluate）
 *   @json:    JSONPath（. 与 [] 的常用子集）
 *   @regex:   正则表达式
 *   ##       正则替换，形如 ##pattern##replacement
 *   后缀      @text @html @href @src @title @content
 *   索引      !0 !-1（列表取项）
 *   组合      && 取全部，|| 取第一个非空，%% 交错合并
 *   脚本      已知的简单写法可转换为声明式操作，其余标记为不兼容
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

/** 把 Jsoup 风格选择器转换为 querySelector 可用的 CSS */
export function jsoupToCss(selector) {
  let s = String(selector || '').trim()
  if (!s) return ''
  // class.xxx / id.xxx / tag.xxx 前缀
  s = s.replace(/(^|[\s>+~,(])class\./g, '$1.')
  s = s.replace(/(^|[\s>+~,(])id\./g, '$1#')
  // tag.div → div
  s = s.replace(/(^|[\s>+~,(])tag\./g, '$1')
  return s
}

/** 解析单条规则字符串 */
export function parseRule(raw) {
  const rule = String(raw ?? '').trim()
  if (!rule) return { kind: 'none', selector: '', attr: null, replace: null, index: null }
  if (hasUnsupportedScript(rule)) return { kind: 'js', selector: rule, raw: rule }
  const { selector: sourceSelector, transform } = splitRuleTransform(rule)
  let rest = sourceSelector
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
  } else if (/^(?:\.?\/\/|\(\.?\/\/)/.test(rest.trim())) {
    kind = 'xpath'
  }
  let attr = null
  const am = /@(text|html|href|src|title|content|ownText|outerHtml|data-[\w-]+)\s*$/i.exec(rest)
  if (am && (kind === 'css' || (kind === 'xpath' && rest[am.index - 1] !== '/'))) {
    attr = normalizeAttribute(am[1])
    rest = rest.slice(0, am.index)
  } else if (kind === 'css' && /^(text|html|href|src|ownText|outerHtml|data-[\w-]+)$/i.test(rest.trim())) {
    attr = normalizeAttribute(rest.trim())
    rest = ''
  }
  const steps = kind === 'css' ? parseJsoupSteps(rest) : null
  const selector = kind === 'css' ? jsoupToCss(rest) : rest.trim()
  return { kind, selector, attr, replace, index, steps, transform, raw: rule }
}

function normalizeAttribute(attribute) {
  const key = attribute.toLowerCase()
  if (key === 'owntext') return 'ownText'
  if (key === 'outerhtml') return 'outerHtml'
  return key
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
  if (input?.nodeType === 9 || input?.nodeType === 1) return input
  return new DOMParser().parseFromString(String(input || ''), 'text/html')
}

function parseJsoupSteps(selector) {
  const stages = selector.trim().split(/\s*@\s*/)
  const pattern = /^(?:(id|class|tag)\.)?([a-z_][\w-]*)(?:\.(-?\d+))?$/i
  const steps = []
  for (const stage of stages) {
    if (stage === 'children') {
      steps.push({ selector: null, index: null })
      continue
    }
    const match = pattern.exec(stage)
    if (!match) return null
    const [, kind, name, position] = match
    if (stages.length === 1 && !kind && position === undefined) return null
    const prefix = kind === 'id' ? '#' : kind === 'class' ? '.' : ''
    steps.push({ selector: prefix + name, index: position === undefined ? null : Number(position) })
  }
  return steps
}

function selectIndex(values, index) {
  if (index == null) return values
  const value = values[index < 0 ? values.length + index : index]
  return value == null ? [] : [value]
}

function cssSelect(root, selector) {
  try {
    const index = /:eq\((-?\d+)\)$/.exec(selector)
    const css = index ? selector.slice(0, index.index) : selector
    return selectIndex(selectCssByText(root, css), index ? Number(index[1]) : null)
  } catch {
    throw new RuleError(selector, 'CSS 或 Jsoup 选择器语法暂不支持')
  }
}

/** Jsoup 的 :contains() 可用于定位章节列表前的标题节点。 */
function selectCssByText(root, selector) {
  const text = /:contains\(\s*(?:"([^"]*)"|'([^']*)'|([^()]*))\s*\)/i.exec(selector)
  if (!text) return [...root.querySelectorAll(selector)]
  const before = selector.slice(0, text.index).trim() || '*'
  const after = selector.slice(text.index + text[0].length)
  const expected = (text[1] ?? text[2] ?? text[3]).trim().toLowerCase()
  const anchors = [...root.querySelectorAll(before)].filter((element) =>
    (element.textContent || '').toLowerCase().includes(expected)
  )
  if (!after.trim()) return anchors
  const result = new Set()
  for (const anchor of anchors) {
    const parent = anchor.parentElement
    if (!parent) continue
    const sibling = Array.from(parent.children).indexOf(anchor) + 1
    for (const node of parent.querySelectorAll(`:scope > :nth-child(${sibling})${after}`)) result.add(node)
  }
  return [...result]
}

function selectCss(root, rule) {
  if (rule.steps) {
    return rule.steps.reduce((nodes, step) => nodes.flatMap((node) =>
      selectIndex(step.selector ? cssSelect(node, step.selector) : [...node.children], step.index)
    ), [root])
  }
  return rule.selector ? cssSelect(root, rule.selector) : [root]
}

function xpathSelect(root, selector) {
  try {
    const doc = root.ownerDocument || root
    const relative = root.nodeType === 1 ? selector.replace(/^(\(?)\/\//, '$1.//') : selector
    const result = doc.evaluate(relative, root, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null)
    const list = []
    for (let i = 0; i < result.snapshotLength; i++) list.push(result.snapshotItem(i))
    return list
  } catch {
    throw new RuleError(selector, 'XPath 选择器无效')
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
function combineRule(rule) {
  // 替换文本、正则和脚本各自拥有语法，里面的运算符不能拆开。
  if (/^\s*@regex|@js\s*:|<js\s*>/i.test(rule)) return null
  let quote = ''
  let depth = 0
  let operator = ''
  let start = 0
  const parts = []
  for (let i = 0; i < rule.length; i++) {
    const char = rule[i]
    if (char === '\\') { i++; continue }
    if (quote) {
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") { quote = char; continue }
    if ('[({'.includes(char)) depth++
    if ('])}'.includes(char)) depth--
    if (depth !== 0) continue
    const pair = rule.slice(i, i + 2)
    if (pair === '##') break
    if (!['&&', '||', '%%'].includes(pair)) continue
    if (operator && pair !== operator) continue
    operator = pair
    parts.push(rule.slice(start, i).trim())
    start = ++i + 1
  }
  if (!operator) return null
  parts.push(rule.slice(start).trim())
  return { operator, parts }
}

function evaluate(input, rule, keepNodes) {
  const raw = String(rule ?? '')
  const combined = combineRule(raw)
  if (combined) {
    const lists = []
    for (const part of combined.parts) {
      const values = evaluate(input, part, keepNodes)
      if (combined.operator === '||' && values.length) return values
      lists.push(values)
    }
    if (combined.operator !== '%%') return lists.flat()
    const first = lists.find((values) => values.length) || []
    return first.flatMap((_, i) => lists.flatMap((values) => i < values.length ? [values[i]] : []))
  }

  const parsed = parseRule(raw)
  if (parsed.kind === 'none') return []
  if (parsed.kind === 'js') throw new UnsupportedRuleError(raw)

  let values
  if (parsed.kind === 'json') {
    values = jsonSelect(input, parsed.selector)
  } else if (parsed.kind === 'regex') {
    const text = typeof input === 'string' ? input : input?.outerHTML || parseHtml(input).documentElement?.outerHTML || ''
    values = regexSelect(text, parsed.selector)
  } else if (parsed.kind === 'css' && input && typeof input === 'object' && !input.nodeType &&
      !parsed.steps && /^[\w$-]+$/.test(parsed.attr || parsed.selector) &&
      Object.hasOwn(input, parsed.attr || parsed.selector)) {
    values = [input[parsed.attr || parsed.selector]]
  } else {
    const root = parseHtml(input)
    values = parsed.kind === 'xpath' ? xpathSelect(root, parsed.selector) : selectCss(root, parsed)
  }

  const selected = selectIndex(values, parsed.index)
  if (keepNodes && !parsed.transform && !parsed.replace) return selected
  return selected.map((value) => {
    const result = value?.nodeType ? nodeValue(value, parsed.attr || 'text') : value
    if (result == null || result === '') return ''
    const replaced = typeof result === 'string' ? applyReplace(result.trim(), parsed.replace) : result
    return parsed.transform ? transformRuleValue(replaced, parsed.transform) : replaced
  }).filter((value) => value !== '' && value != null)
}

export function getString(input, rule) {
  const values = evaluate(input, rule, false)
  const combined = combineRule(String(rule ?? ''))
  if (combined?.operator === '&&' || combined?.operator === '%%') return values.join('\n')
  return String(values[0] ?? '')
}

export function getList(input, rule) {
  return evaluate(input, rule, false)
}

export function getElements(input, rule) {
  return evaluate(input, rule, true)
}

/** 只接受可用于书源请求的 HTTP(S) 地址。 */
export function absoluteUrl(url, base) {
  if (typeof url !== 'string' || !url.trim()) return ''
  try {
    const result = new URL(url.trim(), base)
    return ['http:', 'https:'].includes(result.protocol) && !result.username && !result.password ? result.href : ''
  } catch {
    return ''
  }
}
