import { describe, expect, it } from 'vitest'
import { matchChapter } from '../src/reader/chapterMatch.js'

const chapter = (title, url = '/match') => ({ title, url })

describe('跨书源章节匹配', () => {
  it('支持中西文序号，目录存在序章或顺序不同时仍按章节匹配', () => {
    const target = chapter('第一百零二章 风起')
    const alternate = [chapter('序章', '/foreword'), chapter('Chapter 101 风止', '/before'), chapter('Chapter 102：风起')]
    expect(matchChapter(target, [target], alternate)).toEqual(alternate[2])
  })

  it('章节号相同、正文标题冲突时不按索引替换', () => {
    const target = chapter('第一章 风起')
    expect(matchChapter(target, [target], [chapter('第1章 风止')])).toBeNull()
    expect(matchChapter(target, [target], [chapter('第二章 风起')])).toBeNull()
  })

  it('识别卷号并拒绝重复的无卷章节编号', () => {
    const target = chapter('第二卷 第一章 归来')
    const alternate = [chapter('第一卷 第1章 归来', '/wrong'), chapter('第2卷 第1章 归来')]
    expect(matchChapter(target, [target], alternate)).toEqual(alternate[1])
    const unnamed = chapter('第一章')
    expect(matchChapter(unnamed, [unnamed, unnamed], [unnamed])).toBeNull()
    expect(matchChapter(unnamed, [unnamed], [unnamed, unnamed])).toBeNull()
  })

  it('没有连续章号时只认唯一相同的标题', () => {
    const target = chapter('特别番外：旧事')
    expect(matchChapter(target, [target], [chapter('特别番外 旧事')])).toEqual(chapter('特别番外 旧事'))
    expect(matchChapter(target, [target], [chapter('特别番外 新事')])).toBeNull()
  })
})
