import JSZip from 'jszip'
import { db } from './db.js'
import { getSettings, mergeSources, setSettings } from './repo.js'

export const BACKUP_VERSION = 1

const TABLES = [
  'books',
  'bookFiles',
  'chapters',
  'readingProgress',
  'readingHistory',
  'bookmarks',
  'sources',
  'subscriptions',
  'subscriptionCache',
  'settings',
  'downloadTasks',
  'readingSessions'
]

/** 生成备份数据（scope: meta | reading | full） */
export async function buildBackup(scope = 'meta') {
  const payload = {
    app: 'yuejian',
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    scope,
    data: {}
  }
  if (scope === 'meta') {
    payload.data.settings = await db.settings.toArray()
    payload.data.sources = await db.sources.toArray()
    payload.data.subscriptions = await db.subscriptions.toArray()
    payload.data.subscriptionCache = await db.subscriptionCache.toArray()
    return payload
  }
  if (scope === 'reading') {
    payload.data.settings = await db.settings.toArray()
    payload.data.books = await db.books.toArray()
    payload.data.readingProgress = await db.readingProgress.toArray()
    payload.data.readingHistory = await db.readingHistory.toArray()
    payload.data.bookmarks = await db.bookmarks.toArray()
    payload.data.sources = await db.sources.toArray()
    return payload
  }
  for (const table of TABLES) {
    payload.data[table] = await db.table(table).toArray()
  }
  return payload
}

export function backupStats(payload) {
  const d = payload.data || {}
  return {
    books: d.books?.length || 0,
    chapters: d.chapters?.length || 0,
    sources: d.sources?.length || 0,
    bytes: new Blob([JSON.stringify(payload)]).size
  }
}

/** 导出：JSON 或 ZIP（包含书籍原始文件） */
export async function exportBackup(scope = 'meta') {
  const payload = await buildBackup(scope)
  const name = `yuejian-backup-${new Date().toISOString().slice(0, 10)}`
  if (scope !== 'full') {
    return {
      blob: new Blob([JSON.stringify(payload)], { type: 'application/json' }),
      filename: `${name}.json`
    }
  }
  const zip = new JSZip()
  const files = payload.data.bookFiles || []
  const lightweight = { ...payload, data: { ...payload.data, bookFiles: [] } }
  zip.file('backup.json', JSON.stringify(lightweight))
  for (const file of files) {
    if (!file?.blob) continue
    const path = `files/${file.bookId}/${safeName(file.name || 'book.bin')}`
    zip.file(path, file.blob)
    const book = lightweight.data.books?.find((b) => b.id === file.bookId)
    if (book) book.filePath = path
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  return { blob, filename: `${name}.zip` }
}

function safeName(name) {
  return String(name).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
}

/** 保存到本机（iOS Safari 上会进入「文件」App） */
export async function saveBlob(blob, filename) {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' })
  if (navigator.canShare?.({ files: [file] }) && window.__YUEJIAN_SHARE__) {
    try {
      await navigator.share({ files: [file], title: filename })
      return 'shared'
    } catch {
      /* 用户取消，回退下载 */
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  return 'downloaded'
}

/** 读取备份文件并恢复 */
export async function restoreBackup(file) {
  let payload
  if (file.name?.toLowerCase().endsWith('.zip') || file.type === 'application/zip') {
    const zip = await JSZip.loadAsync(await file.arrayBuffer())
    const entry = zip.file('backup.json')
    if (!entry) throw new Error('ZIP 中缺少 backup.json')
    payload = JSON.parse(await entry.async('text'))
    // 恢复书籍文件
    for (const book of payload.data.books || []) {
      if (!book.filePath) continue
      const blobEntry = zip.file(book.filePath)
      if (blobEntry) {
        const blob = await blobEntry.async('blob')
        await db.bookFiles.put({
          bookId: book.id,
          blob,
          name: book.fileName || 'book.bin',
          type: blob.type,
          size: blob.size
        })
      }
      delete book.filePath
    }
  } else {
    payload = JSON.parse(await file.text())
  }
  if (!payload || payload.app !== 'yuejian') throw new Error('不是阅间的备份文件')
  if (payload.version > BACKUP_VERSION) throw new Error(`备份版本过高（v${payload.version}）`)
  const data = payload.data || {}
  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    for (const table of TABLES) {
      const rows = data[table]
      if (!Array.isArray(rows)) continue
      await db.table(table).clear()
      if (rows.length) await db.table(table).bulkPut(rows)
    }
    if (Array.isArray(data.sources)) await mergeSources()
  })
  return { books: data.books?.length || 0, sources: data.sources?.length || 0 }
}

/** 清空全部本地数据（保留设置可选） */
export async function clearAllData({ keepSettings = true } = {}) {
  const tables = TABLES.filter((t) => !(keepSettings && t === 'settings'))
  await db.transaction('rw', tables.map((t) => db.table(t)), async () => {
    for (const table of tables) await db.table(table).clear()
  })
  if (!keepSettings) await setSettings(await getSettings())
  // 允许下次启动重新导入默认书源
  await setSettings({ seededSources: false, seededChunks: 0 })
}
