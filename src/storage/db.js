import Dexie from 'dexie'

export const db = new Dexie('yuejian')

db.version(1).stores({
  books: 'id, title, author, status, updatedAt, lastReadAt, sourceId',
  bookFiles: 'bookId',
  chapters: 'id, bookId, [bookId+index], index',
  readingProgress: 'bookId, updatedAt',
  readingHistory: '++id, bookId, startedAt',
  bookmarks: '++id, bookId, chapterId, createdAt',
  sources: 'id, name, enabled, group, updatedAt',
  subscriptions: 'id, url, lastFetchedAt',
  subscriptionCache: 'id, updatedAt',
  settings: 'key',
  downloadTasks: 'id, bookId, status, updatedAt'
})

// v2：增加阅读会话表（用于时长统计），演示受控迁移。
db.version(2)
  .stores({
    readingSessions: '++id, bookId, startedAt'
  })
  .upgrade(async (tx) => {
    // 旧版本无会话数据，仅补建表；此处保留迁移入口供后续结构演进使用。
    await tx.table('readingSessions').count()
  })

export const DB_NAME = 'yuejian'
