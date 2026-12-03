import { db } from '../storage/db.js'
import { getSettings, setSettings } from '../storage/repo.js'
import { parseBookSources } from './schema.js'
import { fetchSourcePayload } from './payload.js'

const CHUNK_TIMEOUT = 60000

/** 兼容单文件与分片两种 index 结构 */
function chunksOf(item) {
  if (Array.isArray(item?.chunks) && item.chunks.length) return item.chunks
  if (item?.file) return [{ file: item.file }]
  return []
}

/**
 * 下载内置源的全部分片并合并解析。
 * 用于「内置源库」手动导入，可传入进度回调。
 */
export async function importBuiltinSource(base, item, onProgress) {
  const chunks = chunksOf(item)
  if (!chunks.length) throw new Error('该源没有可下载的分片')
  const all = []
  for (let i = 0; i < chunks.length; i++) {
    const raw = await fetchSourcePayload(`${base}sources/${chunks[i].file}`, { timeout: CHUNK_TIMEOUT })
    const list = parseBookSources(raw)
    all.push(...list)
    onProgress?.({ done: i + 1, total: chunks.length, count: all.length })
  }
  return all
}

/** 把书源批量写入本机（幂等，重复导入会覆盖同 id） */
export async function persistSources(list) {
  if (!list?.length) return 0
  const stamp = Date.now()
  await db.sources.bulkPut(list.map((source) => ({ ...source, updatedAt: stamp })))
  return list.length
}

/**
 * 首次启动导入默认书源。
 *
 * 分片逐包下载、逐包落库，并把已完成包数写进 settings.seededChunks：
 * 中途失败下次启动从断点继续，不会从头重来。
 */
export async function seedDefaultSources() {
  const settings = await getSettings()
  if (settings.seededSources) return { seeded: 0, skipped: true }

  const base = import.meta.env.BASE_URL || '/'
  let seeded = 0
  try {
    const index = JSON.parse(await fetchSourcePayload(`${base}sources/index.json`, { timeout: 20000 }))
    const item = index.sources?.[0]
    const chunks = chunksOf(item || {})
    if (!chunks.length) return { seeded: 0, skipped: true }

    const startAt = Math.min(Number(settings.seededChunks || 0), chunks.length)
    for (let i = startAt; i < chunks.length; i++) {
      const raw = await fetchSourcePayload(`${base}sources/${chunks[i].file}`, { timeout: CHUNK_TIMEOUT })
      seeded += await persistSources(parseBookSources(raw))
      await setSettings({ seededChunks: i + 1 })
    }
    await setSettings({ seededSources: true, seededChunks: 0 })
    return { seeded, total: item.count }
  } catch (err) {
    console.warn('默认书源导入失败', err)
    // seededChunks 保留，下次启动续传；已写入的书源不回滚
    return { seeded, error: err.message }
  }
}

/** 清空数据后允许重新种子 */
export async function resetSourceSeed() {
  await setSettings({ seededSources: false, seededChunks: 0 })
}
