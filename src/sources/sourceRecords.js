import { hashId } from './schema.js'

export function sourceIdentity(source) {
  try {
    const url = new URL(source.url)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return source.id
    url.hash = ''
    url.pathname = url.pathname.replace(/\/+$/, '') || '/'
    return JSON.stringify([Number(source.type || 0), url.href])
  } catch {
    return source.id
  }
}

function comparableSource(source) {
  const { id, updatedAt, lastUpdate, ...config } = source
  return JSON.stringify(config, (_, value) => {
    if (!value || Array.isArray(value) || typeof value !== 'object') return value
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
  })
}

/** 规划同一事务的增量写入，保留现有书源 ID 和启停设置。 */
export function reconcileSources(existing, incoming, { stamp, overwrite = true }) {
  const byIdentity = new Map()
  const usedIds = new Set(existing.map((source) => source.id))
  const duplicates = new Map()
  const puts = new Map()
  const ids = new Set()
  const added = new Set()
  const updated = new Set()

  for (const source of [...existing].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))) {
    const identity = sourceIdentity(source)
    const retained = byIdentity.get(identity)
    if (retained) duplicates.set(source.id, retained.id)
    else byIdentity.set(identity, source)
  }

  for (const input of incoming) {
    const identity = sourceIdentity(input)
    const retained = byIdentity.get(identity)
    let id = retained?.id || input.id
    if (!retained) {
      let suffix = 0
      while (usedIds.has(id)) id = hashId(`${identity}|${suffix++}`)
      usedIds.add(id)
      added.add(id)
    }
    ids.add(id)
    const source = { ...input, id, enabled: retained ? retained.enabled !== false : input.enabled !== false }
    if (retained && (!overwrite || comparableSource(retained) === comparableSource(source))) continue
    if (retained && !added.has(id)) updated.add(id)
    const row = { ...source, updatedAt: stamp }
    puts.set(id, row)
    byIdentity.set(identity, row)
  }

  return {
    rows: [...puts.values()],
    duplicates,
    ids: [...ids],
    added: added.size,
    updated: updated.size,
    skipped: incoming.length - added.size - updated.size
  }
}
