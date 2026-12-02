import { describe, it, expect } from 'vitest'
import { splitChapters } from '../src/reader/txt.js'

describe('TXT 分章', () => {
  it('识别「第 N 章」并切分正文', () => {
    const text = `第一章 开端
这是第一段。
这是第二段。

第二章 继续
第二段内容。`
    const chapters = splitChapters(text)
    expect(chapters).toHaveLength(2)
    expect(chapters[0].title).toBe('第一章 开端')
    expect(chapters[0].content).toContain('这是第一段')
    expect(chapters[1].title).toBe('第二章 继续')
  })

  it('没有章节标记时整篇作为正文', () => {
    const chapters = splitChapters('只有一段文字。\n第二行。')
    expect(chapters).toHaveLength(1)
    expect(chapters[0].title).toBe('正文')
  })

  it('章节标题前的序章单独成一章', () => {
    const text = `序言部分，大概有三十个字符以上，用来触发序章识别逻辑。
第一章 开始
正文。`
    const chapters = splitChapters(text)
    expect(chapters[0].title).toBe('序')
    expect(chapters).toHaveLength(2)
  })

  it('兼容 CRLF 与空内容', () => {
    expect(splitChapters('')).toEqual([])
    const crlf = '第一章 一\r\n内容\r\n'
    expect(splitChapters(crlf)[0].content).toBe('内容')
  })

  it('兼容英文 Chapter', () => {
    const chapters = splitChapters('Chapter 1\nHello\nChapter 2\nWorld')
    expect(chapters).toHaveLength(2)
  })
})
