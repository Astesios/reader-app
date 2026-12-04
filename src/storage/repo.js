import { db } from './db.js'
import { reconcileSources } from '../sources/sourceRecords.js'

const now = () => Date.now()

export const uid = (prefix = 'id') =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

/** ---------- 设置 ---------- */
export const DEFAULT_SETTINGS = {
  theme: 'paper', // paper | sepia | night
  fontFamily: 'serif', // serif | sans
  fontSize: 18,
  lineHeight: 1.75,
  letterSpacing: 0.2,
  paragraphIndent: true,
  pageMode: 'page', // page | scroll
  pageAnimation: 'slide', // slide | fade | none
  readerPadding: 22,
  keepScreenOn: false,
  // 可选：书源代理设置，由下载和在线阅读共用
  proxyUrl: '',
  proxyKey: '',
  // 是否已导入过默认书源（清空数据时重置）
  seededSources: false,
  // 已完成的内置源分片数（断点续传）
  seededChunks: 0,
  // 是否已清理历史版本的示例书
  demoPurged: false,
  updatedAt: 0
}

export async function getSettings() {
  const rows = await db.settings.toArray()
  const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]))
  return { ...DEFAULT_SETTINGS, ...saved }
}

export async function setSetting(key, value) {
  await db.settings.put({ key, value, updatedAt: now() })
}

export async function setSettings(patch) {
  await db.transaction('rw', db.settings, async () => {
    for (const [key, value] of Object.entries(patch)) {
      await db.settings.put({ key, value, updatedAt: now() })
    }
  })
}

/** ---------- 书籍 ---------- */
export async function listBooks(status = 'all') {
  let col = db.books.orderBy('lastReadAt')
  const all = await col.reverse().toArray()
  if (status === 'all') return all
  if (status === 'reading') return all.filter((b) => b.status === 'reading')
  if (status === 'finished') return all.filter((b) => b.status === 'finished')
  return all
}

export async function getBook(id) {
  return db.books.get(id)
}

export async function saveBook(book) {
  const row = { ...book, updatedAt: now() }
  await db.books.put(row)
  return row
}

export async function deleteBook(id) {
  await db.transaction(
    'rw',
    [db.books, db.chapters, db.readingProgress, db.bookFiles, db.bookmarks, db.downloadTasks],
    async () => {
      await db.books.delete(id)
      await db.chapters.where('bookId').equals(id).delete()
      await db.readingProgress.delete(id)
      await db.bookFiles.delete(id)
      await db.bookmarks.where('bookId').equals(id).delete()
      await db.downloadTasks.where('bookId').equals(id).delete()
    }
  )
}

/** ---------- 章节 ---------- */
export async function putChapters(bookId, chapters) {
  await db.transaction('rw', db.chapters, async () => {
    await db.chapters.where('bookId').equals(bookId).delete()
    await db.chapters.bulkPut(
      chapters.map((c, i) => ({
        id: `${bookId}:${i}`,
        bookId,
        index: i,
        title: c.title || `第 ${i + 1} 章`,
        content: c.content || '',
        html: c.html || null,
        url: c.url || null,
        source: c.source || 'local',
        cachedAt: now()
      }))
    )
  })
}

export async function listChapters(bookId) {
  return db.chapters.where('[bookId+index]').between([bookId, -Infinity], [bookId, Infinity]).toArray()
}

export async function getChapter(bookId, index) {
  return db.chapters.get(`${bookId}:${index}`)
}

export async function countChapters(bookId) {
  return db.chapters.where('bookId').equals(bookId).count()
}

/** ---------- 进度 ---------- */
export async function getProgress(bookId) {
  return db.readingProgress.get(bookId)
}

export async function saveProgress(bookId, progress) {
  const row = { bookId, ...progress, updatedAt: now() }
  await db.readingProgress.put(row)
  await db.books.update(bookId, { lastReadAt: now(), status: 'reading' })
  return row
}

/** ---------- 历史 ---------- */
export async function addHistory(entry) {
  return db.readingHistory.add({ ...entry, startedAt: entry.startedAt || now() })
}

export async function recentHistory(limit = 20) {
  return db.readingHistory.orderBy('startedAt').reverse().limit(limit).toArray()
}

export async function totalReadingMs() {
  const rows = await db.readingHistory.toArray()
  return rows.reduce((sum, r) => sum + Math.max(0, (r.endedAt || r.startedAt) - r.startedAt), 0)
}

/** ---------- 书签 ---------- */
export async function listBookmarks(bookId) {
  return db.bookmarks.where('bookId').equals(bookId).reverse().sortBy('createdAt')
}

export async function addBookmark(bm) {
  return db.bookmarks.add({ ...bm, createdAt: now() })
}

export async function removeBookmark(id) {
  return db.bookmarks.delete(id)
}

/** ---------- 书源 ---------- */
export async function listSources() {
  return db.sources.orderBy('updatedAt').reverse().toArray()
}

export async function mergeSources(sources = [], { overwrite = true } = {}) {
  return db.transaction('rw', db.sources, db.books, db.subscriptionCache, async () => {
    const result = reconcileSources(await db.sources.toArray(), sources, { stamp: now(), overwrite })
    if (result.duplicates.size) {
      const oldIds = [...result.duplicates.keys()]
      await db.books.toCollection().modify((book) => {
        const primary = result.duplicates.get(book.sourceId)
        const preferred = result.duplicates.get(book.preferredSourceId)
        const candidates = book.sourceCandidates || []
        if (!primary && !preferred && !candidates.some(({ sourceId }) => result.duplicates.has(sourceId))) return false
        if (primary) book.sourceId = primary
        if (preferred) book.preferredSourceId = preferred
        if (candidates.length) {
          const retained = new Map()
          for (const candidate of candidates) {
            const sourceId = result.duplicates.get(candidate.sourceId) || candidate.sourceId
            if (!retained.has(sourceId)) retained.set(sourceId, { ...candidate, sourceId })
          }
          book.sourceCandidates = [...retained.values()]
        }
      })
      await db.subscriptionCache.toCollection().modify((cached) => {
        if (!Array.isArray(cached.sourceIds) || !cached.sourceIds.some((id) => result.duplicates.has(id))) return false
        cached.sourceIds = [...new Set(cached.sourceIds.map((id) => result.duplicates.get(id) || id))]
      })
      await db.sources.bulkDelete(oldIds)
    }
    if (result.rows.length) await db.sources.bulkPut(result.rows)
    return result
  })
}

export async function deleteSource(id) {
  return db.sources.delete(id)
}

/** ---------- 订阅 ---------- */
export async function listSubscriptions() {
  return db.subscriptions.toArray()
}

export async function saveSubscription(sub) {
  return db.subscriptions.put({ ...sub, lastFetchedAt: sub.lastFetchedAt || 0 })
}

/** ---------- 统计 ---------- */
export async function libraryStats() {
  const books = await db.books.count()
  const chapters = await db.chapters.count()
  const bytes = await estimateBytes()
  return { books, chapters, bytes }
}

export async function estimateBytes() {
  try {
    const est = await navigator.storage?.estimate?.()
    return est?.usage || 0
  } catch {
    return 0
  }
}

export { now }
