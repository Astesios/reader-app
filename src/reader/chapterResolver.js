import { db } from '../storage/db.js'
import { getBook, getChapter } from '../storage/repo.js'
import { SourceEngine } from '../sources/engine.js'
import { assertRequestActive } from '../sources/fetcher.js'
import { loadSourceCatalog, mergeBookCandidates, recoverBook } from '../sources/bookSources.js'
import { matchChapter } from './chapterMatch.js'

/** 同一书架章节可来自不同书源，章节索引、标题和书架关系保持原有目录。 */
export async function resolveChapter(book, index, { signal, onFallback } = {}) {
  const cached = await getChapter(book.id, index)
  assertRequestActive(signal)
  if (cached && (cached.content || cached.html)) return { chapter: cached, from: 'cache' }

  const current = await getBook(book.id)
  if (!current) throw new Error('这本书已从书架移除')
  book = current
  const target = book.toc?.[index]
  const candidates = book.sourceCandidates || []
  if (!book.sourceId && !candidates.length) {
    if (cached) return { chapter: cached, from: 'cache' }
    throw new Error('这一章还没有正文，也没有可用的书源地址')
  }
  if (!target) throw new Error('书架目录里找不到这一章')

  const identity = { title: book.sourceMatchTitle || book.title, author: book.sourceMatchAuthor || book.author }
  const preferred = candidates.find((candidate) => candidate.sourceId === book.preferredSourceId &&
    candidate.sourceId !== book.sourceId)
  const excluded = [book.sourceId]
  const alternate = async (source, candidate, requestSignal) => {
    const { chapters } = await loadSourceCatalog(source, candidate, { expected: identity, signal: requestSignal })
    const match = matchChapter(target, book.toc, chapters)
    if (!match?.url) throw new Error('候选书源未找到相同章节')
    return readSource(source, match.url, requestSignal)
  }

  let result, primaryError
  if (preferred) {
    result = await recoverBook(identity, { candidates: [preferred], sources: [], signal, attempt: alternate })
    excluded.push(preferred.sourceId)
  }

  if (!result) {
    try {
      if (!target.url) throw new Error('原目录没有这一章的地址')
      const source = await db.sources.get(book.sourceId)
      if (!source) throw new Error('原书源已被移除')
      result = await readSource(source, target.url, signal)
    } catch (error) {
      assertRequestActive(signal)
      primaryError = error
    }
  }

  if (!result) result = await recoverBook(identity, { candidates, excluded, signal, onFallback, attempt: alternate })
  assertRequestActive(signal)
  if (!result) throw new Error(`${primaryError.message}，未找到可读的同一章节来源`)

  const row = {
    id: `${book.id}:${index}`,
    bookId: book.id,
    index,
    title: target.title || `第 ${index + 1} 章`,
    content: result.text,
    url: result.url,
    source: 'source',
    sourceId: result.source.id,
    cachedAt: Date.now()
  }
  return db.transaction('rw', db.books, db.chapters, async () => {
    assertRequestActive(signal)
    const latest = await db.books.get(book.id)
    if (!latest) throw new Error('这本书已从书架移除')
    const stored = await getChapter(book.id, index)
    if (stored && (stored.content || stored.html)) return { chapter: stored, from: 'cache' }

    const sourceCandidates = mergeBookCandidates(result.candidates || [], latest.sourceCandidates || [])
    await db.chapters.put(row)
    await db.books.update(book.id, { sourceCandidates, preferredSourceId: result.source.id })
    assertRequestActive(signal)
    return {
      chapter: row,
      from: 'network',
      alternate: result.source.id !== book.sourceId ? result.source.name : null,
      diagnostics: result.diagnostics
    }
  })
}

async function readSource(source, url, signal) {
  const engine = new SourceEngine(source)
  const { text, diagnostics } = await engine.content(url, { signal })
  return { source, url, text, diagnostics }
}
