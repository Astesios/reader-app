import { searchText } from '../sources/searchResults.js'

const DIGITS = '零一二三四五六七八九'
const UNITS = { 十: 10, 百: 100, 千: 1000 }

function ordinal(value) {
  const text = value.replace(/[〇○]/g, '零').replace(/[两兩]/g, '二')
  if (/^\d+$/.test(text)) return Number(text)
  if ([...text].every((char) => DIGITS.includes(char))) {
    return Number(Array.from(text, (char) => DIGITS.indexOf(char)).join(''))
  }

  let total = 0
  let section = 0
  let digit = null
  for (const char of text) {
    if (DIGITS.includes(char)) {
      digit = DIGITS.indexOf(char)
    } else if (char === '万' || char === '萬') {
      total += (section + (digit || 0)) * 10000
      section = 0
      digit = null
    } else if (UNITS[char]) {
      section += (digit ?? 1) * UNITS[char]
      digit = null
    } else {
      return null
    }
  }
  return total + section + (digit ?? 0)
}

const NUMBER = '[0-9零〇○一二两兩三四五六七八九十百千万萬]+'
const VOLUME = new RegExp(`^(?:第\\s*(${NUMBER})\\s*卷|卷\\s*(${NUMBER}))[\\s:：、.．-]*`)
const CHAPTER = new RegExp(`^(?:第\\s*(${NUMBER})\\s*(?:章|节|節|回|话|話)|chapter\\s*(\\d+))`, 'i')

function chapterIdentity(title) {
  const raw = String(title ?? '').normalize('NFKC').trim().replace(/^🔒\s*/, '')
  const volume = VOLUME.exec(raw)
  const text = volume ? raw.slice(volume[0].length) : raw
  const chapter = CHAPTER.exec(text)
  return {
    key: searchText(raw),
    volume: volume ? ordinal(volume[1] || volume[2]) : null,
    number: chapter ? ordinal(chapter[1] || chapter[2]) : null,
    subtitle: chapter ? searchText(text.slice(chapter[0].length)) : ''
  }
}

function sameVolume(a, b) {
  return a.volume == null || b.volume == null || a.volume === b.volume
}

export function matchChapter(reference, originalCatalog, alternateCatalog) {
  const target = chapterIdentity(reference?.title)
  if (!target.key) return null
  const candidates = alternateCatalog.map((chapter) => ({ chapter, identity: chapterIdentity(chapter.title) }))
  const exact = candidates.filter(({ identity }) => identity.key === target.key)
  const originalExact = originalCatalog.filter(({ title }) => chapterIdentity(title).key === target.key)
  if (originalExact.length > 1) return null
  if (exact.length === 1 && (target.number == null || target.subtitle || target.volume != null)) return exact[0].chapter
  if (exact.length > 1 || target.number == null) return null

  const numbered = candidates.filter(({ identity }) => identity.number === target.number && sameVolume(target, identity))
  if (target.subtitle) {
    const named = numbered.filter(({ identity }) => identity.subtitle === target.subtitle)
    if (named.length === 1) return named[0].chapter
    if (named.length > 1) return null
  }

  const originalCount = originalCatalog.filter(({ title }) => {
    const entry = chapterIdentity(title)
    return entry.number === target.number && sameVolume(target, entry)
  }).length
  if (originalCount !== 1 || numbered.length !== 1) return null
  const match = numbered[0]
  // 两个有意义的副标题互相冲突时，序号相同也无法确定是同一章。
  if (target.subtitle && match.identity.subtitle && target.subtitle !== match.identity.subtitle) return null
  // 仅靠序号时，两边的卷信息必须一致。
  return target.volume === match.identity.volume ? match.chapter : null
}
