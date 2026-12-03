import { db } from '../storage/db.js'
import { getSettings, setSettings, deleteBook } from '../storage/repo.js'

/**
 * 清理历史版本预置的示例书（origin=demo / id 以 demo- 开头）。
 * 只执行一次；真实导入的书、书源与阅读记录不受影响。
 */
export async function purgeDemoData() {
  const settings = await getSettings()
  if (settings.demoPurged) return 0

  const demoBooks = await db.books
    .filter((b) => b.origin === 'demo' || String(b.id || '').startsWith('demo-'))
    .toArray()
  for (const book of demoBooks) {
    await deleteBook(book.id)
  }
  await setSettings({ demoPurged: true })
  return demoBooks.length
}
