import { hasUnsupportedScript } from './ruleTransforms.js'

/**
 * 书源 Schema —— 对齐「阅读」(Legado) 书源 JSON 结构。
 *
 * 支持导入：
 *   1. 单个书源对象
 *   2. 书源对象数组
 *   3. { bookSources: [...] }（阅读的导出包裹格式）
 *   4. 本地 JSON 文件、粘贴文本、二维码内容
 *
 * 字段名保持 Legado 的驼峰命名，导入时做一次规范化。
 */

export const SOURCE_TYPE = {
  0: '文本',
  1: '音频',
  2: '图片',
  3: '文件'
}

export const RULE_GROUPS = ['ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleExplore']

export const REQUIRED_FIELDS = ['bookSourceName', 'bookSourceUrl']

export function hashId(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `src_${(h >>> 0).toString(36)}`
}

/** 解析任意来源的导入内容，返回书源数组 */
export function parseBookSources(raw) {
  let data = raw
  if (typeof raw === 'string') {
    const text = raw.trim().replace(/^yuedu:\/\//i, '')
    if (!text) throw new Error('内容为空')
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error('不是合法的 JSON 书源')
    }
  }
  if (Array.isArray(data)) return data.map(normalizeSource)
  if (data && Array.isArray(data.bookSources)) return data.bookSources.map(normalizeSource)
  if (data && Array.isArray(data.data)) return data.data.map(normalizeSource)
  if (data && (data.bookSourceUrl || data.url)) return [normalizeSource(data)]
  throw new Error('未识别的书源格式（需要 Legado 书源 JSON）')
}

export function normalizeSource(raw, index = 0) {
  if (!raw || typeof raw !== 'object') throw new Error('书源必须是对象')
  const name = String(raw.bookSourceName || raw.name || '').trim()
  const url = String(raw.bookSourceUrl || raw.url || '').trim()
  if (!url) throw new Error(`第 ${index + 1} 个书源缺少 bookSourceUrl`)
  const id = raw.id || hashId(url + name)
  const groups = raw.bookSourceGroup || raw.group || ''
  const header = normalizeHeader(raw.header)
  const rules = {}
  for (const group of RULE_GROUPS) {
    rules[group] = normalizeRuleGroup(raw[group])
  }
  return {
    id,
    name: name || url,
    url,
    type: Number(raw.bookSourceType ?? raw.type ?? 0),
    group: groups,
    enabled: raw.enabled !== false,
    comment: raw.bookSourceComment ?? raw.comment ?? '',
    header,
    searchUrl: raw.searchUrl || '',
    exploreUrl: raw.exploreUrl || '',
    variable: raw.variable || '',
    weight: Number(raw.weight || 0),
    lastUpdate: raw.lastUpdate || Date.now(),
    ...rules
    // 不再保存整份 raw：内置源库/IndexedDB 体积减半，分享二维码改用规范化对象
  }
}

function normalizeHeader(header) {
  if (!header) return {}
  if (typeof header === 'object') return header
  try {
    return JSON.parse(header)
  } catch {
    return {}
  }
}

function normalizeRuleGroup(group) {
  if (!group || typeof group !== 'object') return {}
  const out = {}
  for (const [key, value] of Object.entries(group)) {
    out[key] = typeof value === 'string' ? value : String(value ?? '')
  }
  return out
}

/** 校验书源可用性，返回问题列表（空数组表示可用） */
export function validateSource(source) {
  const issues = []
  if (!source.name) issues.push('缺少书源名称')
  if (!source.url) issues.push('缺少书源地址')
  if (!source.searchUrl && !source.exploreUrl) issues.push('缺少搜索地址 searchUrl')
  if (!source.ruleSearch?.bookList && !source.ruleExplore?.bookList) issues.push('缺少书籍列表规则')
  const jsRules = findJsRules(source)
  if (jsRules.length) {
    issues.push(`包含 ${jsRules.length} 条暂不支持的 JavaScript 规则：${jsRules.slice(0, 3).join('、')}`)
  }
  return issues
}

/** 找出无法转成声明式操作的脚本规则路径。 */
export function findJsRules(source) {
  const found = ['searchUrl', 'exploreUrl'].filter((field) => /@js\s*:|<js\s*>/i.test(source[field]))
  for (const group of RULE_GROUPS) {
    for (const [field, value] of Object.entries(source[group] || {})) {
      if (typeof value === 'string' && hasUnsupportedScript(value)) found.push(`${group}.${field}`)
    }
  }
  return found
}

/** 生成书源摘要，用于列表展示 */
export function summarizeSource(source) {
  const rules = ['ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent']
  const supported = rules.filter((g) => Object.values(source[g] || {}).some(Boolean)).length
  return {
    name: source.name,
    url: source.url,
    group: source.group || '未分组',
    rules: supported,
    enabled: source.enabled
  }
}
