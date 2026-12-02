import { db } from '../storage/db.js'
import { parseBookSources, hashId } from '../sources/schema.js'
import { fetchText } from '../sources/fetcher.js'
import { saveSource, now } from '../storage/repo.js'

/**
 * 订阅：一个 URL 指向 Legado 书源合集 JSON。
 * 纯前端直连，因此订阅地址必须允许跨域（例如 GitHub raw）。
 */
export async function addSubscription(url, name = '') {
  const text = await fetchText(url, { timeout: 20000 })
  const sources = parseBookSources(text)
  if (!sources.length) throw new Error('订阅内容里没有书源')
  const id = hashId(`sub:${url}`)
  const stamp = now()
  for (const source of sources) {
    await saveSource(source)
  }
  await db.subscriptions.put({
    id,
    url,
    name: name || new URL(url).host,
    count: sources.length,
    lastFetchedAt: stamp,
    status: 'ok'
  })
  await db.subscriptionCache.put({
    id,
    url,
    count: sources.length,
    sourceIds: sources.map((s) => s.id),
    updatedAt: stamp
  })
  return { id, count: sources.length }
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
