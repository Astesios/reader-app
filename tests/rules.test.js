import { describe, it, expect } from 'vitest'
import { jsoupToCss, parseRule, applyReplace, jsonPath, getString, getElements, absoluteUrl } from '../src/sources/rules.js'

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

describe('内置书源规则组合', () => {
  it('把书籍 ID 与固定地址拼接，缺失 ID 时保留空值', () => {
    const rule = "$.id@js:'https://www.heiyan.com/book/'+result"
    expect(getString({ id: 1234 }, rule)).toBe('https://www.heiyan.com/book/1234')
    expect(getString({}, rule)).toBe('')
  })

  it('把既有的正文清洗写法转换为静态操作', () => {
    const rule = String.raw`$.chapter.htmlContent<js>result.replace(/<.*?>/g,'').replace(/\r/g,'\n　　')</js>`
    expect(getString({ chapter: { htmlContent: '<b>甲</b>\r乙' } }, rule)).toBe('甲\n　　乙')
  })

  it('拒绝包含网络或多条语句的脚本', () => {
    expect(() => getString({ id: 1 }, '$.id@js:java.ajax(result)')).toThrow('JavaScript')
    expect(() => getString({ id: 1 }, "$.id<js>'fixed'+result; doSomething()</js>")).toThrow('JavaScript')
  })

  it('识别省略前缀的 XPath，并保留属性轴', () => {
    expect(parseRule('//@href')).toMatchObject({ kind: 'xpath', selector: '//@href' })
    expect(parseRule('.//a/text()').kind).toBe('xpath')
  })

  it('支持结果交错及回退，不拆开带运算符的字段名', () => {
    const rows = { a: [1, 3], b: [2, 4], 'x||y': '合并' }
    expect(getElements(rows, '$.a[*]%%$.b[*]')).toEqual([1, 2, 3, 4])
    expect(getString(rows, '$.missing || $["x||y"]')).toBe('合并')
    expect(getString(rows, '$.a[0]&&$.b[0]')).toBe('1\n2')
  })

  it('仅保留可用于书源请求的绝对或相对链接', () => {
    const base = 'https://books.example/search'
    expect(absoluteUrl('/book/1', base)).toBe('https://books.example/book/1')
    expect(absoluteUrl('javascript:alert(1)', base)).toBe('')
    expect(absoluteUrl('https://user:pass@books.example')).toBe('')
    expect(absoluteUrl('')).toBe('')
  })
})

describe('目录规则', () => {
  it('把裸 href 及 data-url 解析为节点属性', () => {
    expect(parseRule('href')).toMatchObject({ kind: 'css', selector: '', attr: 'href' })
    expect(parseRule('a@data-url')).toMatchObject({ selector: 'a', attr: 'data-url' })
    expect(parseRule('id.list-chapterAll@dl@dd').steps.map((step) => step.selector))
      .toEqual(['#list-chapterAll', 'dl', 'dd'])
  })

  it('从 JSON 章节条目读取省略 JSONPath 前缀的字段', () => {
    expect(getString({ href: '/book/1', title: '第一章' }, 'href')).toBe('/book/1')
    expect(getString({ url: '/book/2', name: '第二章' }, 'url')).toBe('/book/2')
    expect(getString({ title: '第一章' }, 'title')).toBe('第一章')
  })
})
