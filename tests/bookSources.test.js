import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bookCandidate, mergeBookCandidates, recoverBook, sameBook } from '../src/sources/bookSources.js'
import { resolveChapter } from '../src/reader/chapterResolver.js'

const fixtures = vi.hoisted(() => ({
  sourceRows: new Map(), books: new Map(), chapters: new Map(), engineCalls: [],
  sources: [], search: new Map(), toc: new Map(), content: new Map(), details: new Map()
}))

vi.mock('../src/storage/db.js', () => ({
  db: {
    sources: { get: async (id) => fixtures.sourceRows.get(id) },
    books: {
      get: async (id) => fixtures.books.get(id),
      update: async (id, patch) => Object.assign(fixtures.books.get(id), patch)
    },
    chapters: { put: async (row) => fixtures.chapters.set(row.id, row) },
    transaction: async (...args) => args.at(-1)()
  }
}))
vi.mock('../src/storage/repo.js', () => ({
  listSources: async () => fixtures.sources,
  getBook: async (id) => fixtures.books.get(id),
  getChapter: async (id, index) => fixtures.chapters.get(`${id}:${index}`)
}))
vi.mock('../src/sources/engine.js', () => ({
  SourceEngine: class {
    constructor(source) { this.source = source }
    async search() {
      fixtures.engineCalls.push(['search', this.source.id])
      return { items: fixtures.search.get(this.source.id) || [] }
    }
    async bookInfo(url) {
      fixtures.engineCalls.push(['info', url])
      const book = fixtures.details.get(url)
      if (!book) throw new Error('获取详情失败')
      return { book }
    }
    async toc(url) {
      fixtures.engineCalls.push(['toc', url])
      return { chapters: fixtures.toc.get(url) || [] }
    }
    async content(url) {
      fixtures.engineCalls.push(['content', url])
      if (!fixtures.content.has(url)) throw new Error('正文不可达')
      return { text: fixtures.content.get(url), diagnostics: [] }
    }
  }
}))

let iteration = 0
const buildSource = (id) => ({
  id, name: id, enabled: true, updatedAt: ++iteration, url: `https://${id}.example`,
  searchUrl: '/search?q={{key}}', ruleSearch: { bookList: '$.items' }
})
const primary = 'https://one.example'
const secondary = 'https://two.example'
const identity = { title: '测试书籍', author: '作者二' }

function setup({ withCandidate = true, author = identity.author } = {}) {
  const one = buildSource('one')
  const two = buildSource('two')
  fixtures.sourceRows.set(one.id, one)
  fixtures.sourceRows.set(two.id, two)
  fixtures.sources = [one, two]
  const alternate = { name: identity.title, author, bookUrl: secondary + '/book' }
  fixtures.search.set(two.id, [alternate])
  fixtures.details.set(secondary + '/book', { name: identity.title, author, tocUrl: secondary + '/toc' })
  fixtures.toc.set(secondary + '/toc', [
    { title: '序章', url: secondary + '/prologue' },
    { title: '第1章 风起', url: secondary + '/ch-a' },
    { title: '第2章 云涌', url: secondary + '/ch-b' }
  ])
  fixtures.content.set(secondary + '/ch-a', '来自第二书源的首章')
  fixtures.content.set(secondary + '/ch-b', '来自第二书源的第二章')
  const book = {
    ...identity, id: 'reader-book', origin: 'source', sourceId: one.id,
    bookUrl: primary + '/book', sourceCandidates: withCandidate ? [bookCandidate(two, alternate)] : undefined,
    toc: [{ title: '第一章 风起', url: primary + '/one' }, { title: '第二章 云涌', url: primary + '/two' }]
  }
  fixtures.books.set(book.id, book)
  return book
}

beforeEach(() => {
  for (const item of ['sourceRows', 'books', 'chapters', 'search', 'toc', 'content', 'details']) fixtures[item].clear()
  fixtures.engineCalls.length = 0
})

describe('书籍识别', () => {
  it('单列未知作者的作品，也不把同名不同作者当成同一本', () => {
    expect(sameBook(identity, { name: '《测试书籍》', author: '作者：作者二' })).toBe(true)
    expect(sameBook(identity, { name: identity.title, author: '其他人' })).toBe(false)
    expect(sameBook({ title: identity.title, author: '佚名' }, { title: identity.title, author: '佚名' })).toBe(false)
  })

  it('一个来源只保留一份记录', () => {
    expect(mergeBookCandidates([{ sourceId: '1', bookUrl: '/a' }], [
      { sourceId: '1', bookUrl: '/another' }, { sourceId: '2', bookUrl: '/b' }
    ])).toEqual([{ sourceId: '1', bookUrl: '/a' }, { sourceId: '2', bookUrl: '/b' }])
  })
})

describe('正文换源', () => {
  it('原源失败时读同一章，后续优先备用源，并保持原目录索引', async () => {
    const book = setup()
    const first = await resolveChapter(book, 0)
    expect(first).toMatchObject({ from: 'network', alternate: 'two', chapter: { index: 0, content: '来自第二书源的首章' } })
    expect(book.preferredSourceId).toBe('two')
    expect(book.sourceId).toBe('one')
    expect(book.toc[0].url).toBe(primary + '/one')

    const second = await resolveChapter(book, 1)
    expect(second.chapter.content).toBe('来自第二书源的第二章')
    expect(fixtures.engineCalls).not.toContainEqual(['content', primary + '/two'])
    expect(fixtures.engineCalls.filter(([action]) => action === 'toc')).toHaveLength(1)

    const callCount = fixtures.engineCalls.length
    await expect(resolveChapter(book, 0)).resolves.toMatchObject({ from: 'cache' })
    expect(fixtures.engineCalls).toHaveLength(callCount)
  })

  it('老书没有备用源时会搜索并保存匹配的来源', async () => {
    const book = setup({ withCandidate: false })
    await expect(resolveChapter(book, 0)).resolves.toMatchObject({ alternate: 'two' })
    expect(fixtures.engineCalls).toContainEqual(['search','two'])
    expect(book.sourceCandidates).toEqual([expect.objectContaining({ sourceId: 'two' })])
  })

  it('拒绝同名不同作者的备用书', async () => {
    const book = setup({ author: '另一个人' })
    await expect(resolveChapter(book, 0)).rejects.toThrow('未找到可读的同一章节来源')
    expect(fixtures.engineCalls).not.toContainEqual(['content', secondary + '/ch-a'])
    expect(fixtures.chapters.size).toBe(0)
  })

  it('备用候选停用后跳过，取消阅读不会写入正文', async () => {
    const book = setup()
    fixtures.sourceRows.get('two').enabled = false
    await expect(resolveChapter(book, 0)).rejects.toThrow('未找到可读')
    const controller = new AbortController()
    controller.abort()
    await expect(resolveChapter(book, 0, { signal: controller.signal })).rejects.toHaveProperty('name', 'AbortError')
    expect(fixtures.chapters.size).toBe(0)
  })

  it('候选不可用时从搜索结果找到可加载的详情来源', async () => {
    setup({ withCandidate: false })
    const result = await recoverBook(identity, {
      excluded: ['one'],
      attempt: async (source) => ({ name: source.name })
    })
    expect(result).toMatchObject({ name: 'two', candidate: { sourceId: 'two' } })
  })
})
