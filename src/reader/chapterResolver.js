import { db } from '../storage/db.js'
import { getChapter } from '../storage/repo.js'
import { SourceEngine } from '../sources/engine.js'

/**
 * 章节解析：本地已缓存则直接返回；否则按目录里的 url 从书源抓取并写入 IndexedDB。
 * 书源书的正文按章懒加载，避免加入书架时批量请求。
 */
export async function resolveChapter(book, index) {
  const cached = await getChapter(book.id, index)
  if (cached && (cached.content || cached.html)) return { chapter: cached, from: 'cache' }

  const tocItem = book.toc?.[index]
  if (!tocItem?.url) {
    if (cached) return { chapter: cached, from: 'cache' }
    throw new Error('这一章还没有正文，也没有可用的书源地址')
  }
  if (!book.sourceId) throw new Error('这本书没有关联书源，无法在线获取正文')

  const source = await db.sources.get(book.sourceId)
  if (!source) throw new Error('书源已被删除，无法获取正文')

  const engine = new SourceEngine(source)
  const { text } = await engine.content(tocItem.url)
  const row = {
    id: `${book.id}:${index}`,
    bookId: book.id,
    index,
    title: tocItem.title || `第 ${index + 1} 章`,
    content: text,
    url: tocItem.url,
    source: 'source',
    cachedAt: Date.now()
  }
  await db.chapters.put(row)
  return { chapter: row, from: 'network', diagnostics: engine.diagnostics }
}
