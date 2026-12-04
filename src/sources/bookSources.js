import { db } from '../storage/db.js'
import { listSources } from '../storage/repo.js'
import { assertRequestActive } from './fetcher.js'
import { SourceEngine } from './engine.js'
import { prepareSearchRequest } from './searchRequest.js'
import { searchText } from './searchResults.js'

const MAX_CANDIDATES = 16
const MAX_DISCOVERY_SOURCES = 32
const RECOVERY_TIMEOUT = 30000
const ATTEMPT_TIMEOUT = 11000
const CATALOG_TTL = 15 * 60 * 1000
const unknownAuthors = new Set(['佚名', '未知', '作者未知', '不详', '未详', '匿名', 'unknown'])
const catalogs = new Map()
const discoveryHistory = new Map()

export function normalizeAuthor(value) {
  const author = searchText(String(value || '').normalize('NFKC').replace(/^\s*作者\s*[:：]\s*/, ''))
  return unknownAuthors.has(author) ? '' : author
}

function normalizedTitle(book) {
  return searchText(book.title || book.name)
}

export function sameBook(a, b) {
  const title = normalizedTitle(a)
  const author = normalizeAuthor(a.author)
  return Boolean(title && author && title === normalizedTitle(b) && author === normalizeAuthor(b.author))
}

export function bookCandidate(source, item) {
  return { sourceId: source.id, bookUrl: item.bookUrl, title: item.name, author: item.author }
}

export function mergeBookCandidates(...lists) {
  const bySource = new Map()
  for (const candidate of lists.flat()) {
    if (!candidate?.sourceId || !candidate.bookUrl || bySource.has(candidate.sourceId)) continue
    bySource.set(candidate.sourceId, candidate)
    if (bySource.size === MAX_CANDIDATES) break
  }
  return [...bySource.values()]
}

function remember(map, key, value, limit) {
  map.delete(key)
  map.set(key, value)
  if (map.size > limit) map.delete(map.keys().next().value)
}

function deadline(parent, milliseconds) {
  const controller = new AbortController()
  const abort = () => controller.abort(parent?.reason)
  parent?.addEventListener('abort', abort, { once: true })
  if (parent?.aborted) abort()
  const timer = setTimeout(() => controller.abort(new DOMException('换源等待超时', 'TimeoutError')), milliseconds)
  return {
    signal: controller.signal,
    stop() {
      clearTimeout(timer)
      parent?.removeEventListener('abort', abort)
      controller.abort()
    }
  }
}

export async function loadSourceCatalog(source, candidate, { expected, signal } = {}) {
  const key = JSON.stringify([source.id, source.updatedAt, candidate.bookUrl])
  let catalog = catalogs.get(key)
  if (!catalog || catalog.expires <= Date.now()) {
    const engine = new SourceEngine(source)
    const { book } = await engine.bookInfo(candidate.bookUrl, { signal, timeout: 7000 })
    const identity = {
      title: book.name || candidate.title,
      author: normalizeAuthor(book.author) ? book.author : candidate.author
    }
    if (expected && !sameBook(expected, identity)) throw new Error('候选书源未确认是同一本书')
    const { chapters } = await engine.toc(book.tocUrl || candidate.bookUrl, { signal, timeout: 7000 })
    catalog = { book, identity, chapters, expires: Date.now() + CATALOG_TTL }
    remember(catalogs, key, catalog, 30)
  }
  if (expected && !sameBook(expected, catalog.identity)) throw new Error('候选书源未确认是同一本书')
  return catalog
}

function nextDiscoveryBatch(book, sources, tried) {
  const key = JSON.stringify([normalizedTitle(book), normalizeAuthor(book.author)])
  const previous = discoveryHistory.get(key)
  const history = previous?.expires > Date.now() ? previous.searched : new Set()
  const keyword = book.title || book.name
  const eligible = []
  for (const source of sources) {
    if (source.enabled === false || Number(source.type || 0) !== 0 || tried.has(source.id) || !source.ruleSearch?.bookList) continue
    try {
      const request = prepareSearchRequest(source, keyword, 1, {})
      const priority = request.url.startsWith('https:') ? (request.options.method === 'GET' ? 0 : 1) : 2
      eligible.push({ source, priority })
    } catch {
      // 先跳过当前解析器无法构造的搜索请求。
    }
  }
  eligible.sort((a, b) => a.priority - b.priority || (Number(b.source.weight) || 0) - (Number(a.source.weight) || 0))
  if (eligible.every(({ source }) => history.has(source.id))) history.clear()
  const batch = eligible.filter(({ source }) => !history.has(source.id)).slice(0, MAX_DISCOVERY_SOURCES)
    .map(({ source }) => source)
  remember(discoveryHistory, key, { searched: history, expires: Date.now() + CATALOG_TTL }, 30)
  return { batch, history }
}

/** 先尝试已知来源。需要时再限量搜索已启用的源，找到可用结果即停止。 */
export async function recoverBook(book, {
  candidates = [], excluded = [], sources, signal, onFallback, attempt
}) {
  assertRequestActive(signal)
  if (!normalizedTitle(book) || !normalizeAuthor(book.author)) return null
  onFallback?.()
  const operation = deadline(signal, RECOVERY_TIMEOUT)
  const tried = new Set(excluded)
  const preferred = mergeBookCandidates(candidates)
  const discovered = []
  let winner = null

  async function trySource(source, candidate) {
    if (!source || source.enabled === false || operation.signal.aborted) return
    const job = deadline(operation.signal, ATTEMPT_TIMEOUT)
    try {
      const result = await attempt(source, candidate, job.signal)
      if (!winner && result && !job.signal.aborted) {
        winner = { ...result, candidate, candidates: mergeBookCandidates([candidate], preferred, discovered) }
        operation.stop()
      }
    } catch (error) {
      if (!job.signal.aborted) console.warn(`[book fallback] ${source.name}: ${error.message}`)
    } finally {
      job.stop()
    }
  }

  async function runPool(items, concurrency, run) {
    let next = 0
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (!operation.signal.aborted && next < items.length) await run(items[next++])
    }))
  }

  try {
    await runPool(preferred, 3, async (candidate) => {
      if (tried.has(candidate.sourceId)) return
      tried.add(candidate.sourceId)
      const source = await db.sources.get(candidate.sourceId)
      await trySource(source, candidate)
    })
    if (winner || operation.signal.aborted) return winner

    const { batch, history } = nextDiscoveryBatch(book, sources ?? await listSources(), tried)
    await runPool(batch, 4, async (source) => {
      history.add(source.id)
      let items
      try {
        const engine = new SourceEngine(source)
        const result = await engine.search(book.title || book.name, { signal: operation.signal, timeout: 6500 })
        items = result.items
      } catch {
        return
      }
      const matching = items.filter((item) => normalizedTitle(item) === normalizedTitle(book) &&
        (!normalizeAuthor(item.author) || sameBook(book, item)))
      const exact = matching.filter((item) => sameBook(book, item))
      const selected = exact.length ? exact : matching
      const unique = new Map(selected.map((item) => [item.bookUrl, item]))
      if (unique.size !== 1) return
      const candidate = bookCandidate(source, unique.values().next().value)
      if (sameBook(book, candidate)) discovered.push(candidate)
      await trySource(source, candidate)
    })
    return winner
  } finally {
    operation.stop()
    assertRequestActive(signal)
  }
}
