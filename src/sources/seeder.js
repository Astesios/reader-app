import { db } from '../storage/db.js'
import { getSettings, setSettings } from '../storage/repo.js'
import { parseBookSources } from './schema.js'

/**
 * 首次启动时从「内置源库」自动导入默认书源。
 *
 * 只执行一次（settings.seededSources 标记）；清空本机数据时会重置该标记。
 * 拉取失败静默跳过，不影响应用启动。
 */
export async function seedDefaultSources() {
  const settings = await getSettings()
  if (settings.seededSources) return { seeded: 0, skipped: true }

  const base = import.meta.env.BASE_URL || '/'
  try {
    const indexRes = await fetch(`${base}sources/index.json`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(20000)
    })
    if (!indexRes.ok) return { seeded: 0, skipped: true }
    const index = await indexRes.json()
    const item = index.sources?.[0]
    if (!item?.file) return { seeded: 0, skipped: true }

    // 合集可能有数 MB，给足时间但避免无限等待
    const fileRes = await fetch(`${base}sources/${item.file}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(120000)
    })
    if (!fileRes.ok) return { seeded: 0, skipped: true }

    const list = parseBookSources(await fileRes.text())
    if (!list.length) return { seeded: 0, skipped: true }

    const stamp = Date.now()
    const rows = list.map((source) => ({ ...source, updatedAt: stamp }))
    // 批量写入，822 条也只走一次事务
    await db.sources.bulkPut(rows)
    await setSettings({ seededSources: true })
    return { seeded: rows.length, name: item.name || '' }
  } catch (err) {
    console.warn('默认书源导入失败', err)
    return { seeded: 0, error: err.message }
  }
}

/** 清空数据后允许重新种子 */
export async function resetSourceSeed() {
  await setSettings({ seededSources: false })
}
