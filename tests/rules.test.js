import { describe, it, expect } from 'vitest'
import { jsoupToCss, parseRule, applyReplace, jsonPath } from '../src/sources/rules.js'

describe('Jsoup 选择器转换', () => {
  it('class./id./tag. 前缀转 CSS', () => {
    expect(jsoupToCss('class.book-item')).toBe('.book-item')
    expect(jsoupToCss('id.list')).toBe('#list')
    expect(jsoupToCss('tag.div')).toBe('div')
    expect(jsoupToCss('class.book-item@text')).toBe('.book-item@text')
  })

  it('保留组合选择器', () => {
    expect(jsoupToCss('class.item class.title')).toBe('.item .title')
  })
})

describe('规则解析', () => {
  it('默认 CSS + @text', () => {
    const r = parseRule('class.item@text')
    expect(r.kind).toBe('css')
    expect(r.attr).toBe('text')
    expect(r.selector).toBe('.item')
  })

  it('识别 @xpath / @json / @regex', () => {
    expect(parseRule('@xpath://div').kind).toBe('xpath')
    expect(parseRule('@json:$.books[*].name').kind).toBe('json')
    expect(parseRule('@regex:<title>(.*?)</title>').kind).toBe('regex')
  })

  it('识别 @js 为不支持', () => {
    expect(parseRule('@js:result.replace("a","b")').kind).toBe('js')
  })

  it('解析替换与索引', () => {
    const r = parseRule('class.item@href!-1##http://a##http://b')
    expect(r.replace).toEqual({ pattern: 'http://a', replacement: 'http://b' })
    expect(r.index).toBe(-1)
    expect(r.attr).toBe('href')
  })

  it('applyReplace 全局替换', () => {
    expect(applyReplace('a-b-c', { pattern: '-', replacement: '' })).toBe('abc')
  })
})

describe('JSONPath 子集', () => {
  const data = { books: [{ name: '一' }, { name: '二' }], total: 2 }
  it('对象取值', () => {
    expect(jsonPath(data, '$.total')).toBe(2)
    expect(jsonPath(data, '$.books[0].name')).toBe('一')
  })
  it('数组下标', () => {
    expect(jsonPath(data, '$.books[1].name')).toBe('二')
  })
})
