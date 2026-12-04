const scriptMarker = /@js\s*:|<js\s*>/i
const literal = String.raw`(?:'[^'\\\r\n]*'|"[^"\\\r\n]*")`
const value = String.raw`(?:result(?:\s*\.\s*match\(\/\\d\+\$\/\)\[0\])?)`
const concat = new RegExp(`^(?:(${literal})\\s*\\+\\s*)?(${value})(?:\\s*\\+\\s*(${literal}))?$`)
const stripTagCleanup = /^result\.replace\(\/<\.\*\?>\/g,\s*(['"])\1\)\.replace\(\/\\r\/g,\s*(['"])\\n　　\2\)$/

export function splitRuleTransform(rule) {
  const match = scriptMarker.exec(rule)
  if (!match) return { selector: rule, transform: null }
  const selector = rule.slice(0, match.index).trim()
  let expression = rule.slice(match.index + match[0].length).trim()
  if (match[0].startsWith('<')) {
    if (!/<\/js\s*>$/i.test(expression)) return { selector, transform: null }
    expression = expression.replace(/<\/js\s*>$/i, '').trim()
  }
  expression = expression.replace(/;$/, '').trim()
  // 只识别固定语法并转换为数据，保留原始导入规则。
  const parts = selector && concat.exec(expression)
  if (parts) {
    const [, before, input, after] = parts
    return {
      selector,
      transform: {
        kind: 'affix',
        before: before?.slice(1, -1) || '',
        after: after?.slice(1, -1) || '',
        trailingDigits: input.trim() !== 'result'
      }
    }
  }
  if (selector && stripTagCleanup.test(expression)) {
    return { selector, transform: { kind: 'stripTagsAndSplitLines' } }
  }
  return { selector, transform: null }
}

export function hasUnsupportedScript(rule) {
  return scriptMarker.test(rule) && !splitRuleTransform(rule).transform
}

export function transformRuleValue(value, transform) {
  const text = String(value)
  if (transform.kind === 'stripTagsAndSplitLines') return text.replace(/<.*?>/g, '').replace(/\r/g, '\n　　')
  const input = transform.trailingDigits ? /\d+$/.exec(text)?.[0] : text
  return input == null ? '' : transform.before + input + transform.after
}
