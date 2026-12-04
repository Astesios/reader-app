import { db } from '../storage/db.js'
import { parseBookSources, hashId } from '../sources/schema.js'
import { fetchSourceText } from '../sources/proxyFetch.js'
import { mergeSources, now } from '../storage/repo.js'

/**
 * 订阅：一个 URL 指向 Legado 书源合集 JSON。
 * 优先直接下载，必要时用已经配置的代理。
 */
export async function addSubscription(url, name = '') {
  const text = await fetchSourceText(url)
  const sources = parseBookSources(text)
  if (!sources.length) throw new Error('订阅内容里没有书源')
  const id = hashId(`sub:${url}`)
  const stamp = now()
  return db.transaction('rw', db.sources, db.books, db.subscriptions, db.subscriptionCache, async () => {
    const { ids } = await mergeSources(sources)
    await db.subscriptions.put({
      id, url, name: name || new URL(url).host, count: ids.length, lastFetchedAt: stamp, status: 'ok'
    })
    await db.subscriptionCache.put({ id, url, count: ids.length, sourceIds: ids, updatedAt: stamp })
    return { id, count: ids.length }
  })
}

export async function refreshSubscription(sub) {
  try {
    const result = await addSubscription(sub.url, sub.name)
    return { ...result, ok: true }
  } catch (err) {
    await db.subscriptions.update(sub.id, { status: 'error', lastError: err.message, lastFetchedAt: now() })
    return { ok: false, message: err.message }
  }
}

export async function listSubscriptions() {
  return db.subscriptions.toArray()
}
