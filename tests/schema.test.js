import { describe, it, expect } from 'vitest'
import { parseBookSources, normalizeSource, validateSource, findJsRules, hashId } from '../src/sources/schema.js'

const sample = {
  bookSourceName: '示例源',
  bookSourceUrl: 'https://example.com',
  bookSourceGroup: '小说',
  searchUrl: 'https://example.com/search?q={{key}}',
  ruleSearch: {
    bookList: 'class.result',
    name: 'class.name@text',
    author: 'class.author@text',
    bookUrl: 'class.name@href'
  },
  ruleBookInfo: { name: 'id.info h1@text' },
  ruleToc: { chapterList: 'id.list a', chapterName: '@text', chapterUrl: '@href' },
  ruleContent: { content: 'id.content@html' }
}

describe('书源导入', () => {
  it('接受单个对象', () => {
    const list = parseBookSources(JSON.stringify(sample))
    expect(list).toHaveLength(1)
    expect(list[0].name).toBe('示例源')
    expect(list[0].searchUrl).toContain('{{key}}')
  })

  it('接受数组与 bookSources 包裹', () => {
    expect(parseBookSources(JSON.stringify([sample, sample]))).toHaveLength(2)
    expect(parseBookSources(JSON.stringify({ bookSources: [sample] }))).toHaveLength(1)
  })

  it('去掉 yuedu:// 前缀', () => {
    expect(parseBookSources('yuedu://' + JSON.stringify(sample))).toHaveLength(1)
  })

  it('缺少 URL 时拒绝', () => {
    expect(() => parseBookSources(JSON.stringify({ bookSourceName: 'x' }))).toThrow()
  })

  it('非法 JSON 给出明确错误', () => {
    expect(() => parseBookSources('not json')).toThrow('不是合法的 JSON 书源')
  })
})

describe('书源校验', () => {
  it('正常书源无阻塞问题', () => {
    const s = normalizeSource(sample)
    expect(validateSource(s)).toEqual([])
  })

  it('识别缺 searchUrl', () => {
    const s = normalizeSource({ ...sample, searchUrl: '' })
    expect(validateSource(s).join()).toContain('searchUrl')
  })

  it('识别 @js 规则并报告数量', () => {
    const s = normalizeSource({
      ...sample,
      ruleContent: { content: '@js:result.replace(/a/g,"")' }
    })
    expect(findJsRules(s)).toHaveLength(1)
    expect(validateSource(s).join()).toContain('JavaScript')
  })

  it('header 字符串会被解析为对象', () => {
    const s = normalizeSource({ ...sample, header: '{"User-Agent":"test"}' })
    expect(s.header['User-Agent']).toBe('test')
  })

  it('hashId 稳定', () => {
    expect(hashId('https://a.com')).toBe(hashId('https://a.com'))
    expect(hashId('https://a.com')).not.toBe(hashId('https://b.com'))
  })
})
