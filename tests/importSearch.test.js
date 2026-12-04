import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifySourceInput } from '../src/sources/importInput.js'
import { normalizeSource, parseBookSources } from '../src/sources/schema.js'
import { reconcileSources, sourceIdentity } from '../src/sources/sourceRecords.js'
import { resultPosition, searchRank, searchText } from '../src/sources/searchResults.js'
import { fetchSourceText } from '../src/sources/proxyFetch.js'
import worker from '../workers/source-proxy.js'

vi.mock('../src/storage/repo.js', () => ({
  getSettings: async () => ({ proxyUrl: 'https://worker.example', proxyKey: 'fixture-key' })
}))
afterEach(() => vi.unstubAllGlobals())

describe('书源扫码和下载', () => {
  it('能往返导入应用自己分享的规范化单书源对象', () => {
    const source = normalizeSource({
      bookSourceName: '示例', bookSourceUrl: 'https://books.example',
      bookSourceType: 2, bookSourceComment: '简介', ruleSearch: { bookList: '$.items[*]' }
    })
    const { text } = classifySourceInput('yuedu://' + encodeURIComponent(JSON.stringify(source)))
    expect(parseBookSources(text)).toEqual([source])
  })

  it('识别 Legado 导入链接和 GitHub 文件链接', () => {
    const url = 'https://github.com/example/sources/blob/main/source.json'
    expect(classifySourceInput('legado://import/bookSource?src=' + encodeURIComponent(url)))
      .toEqual({ url: 'https://raw.githubusercontent.com/example/sources/main/source.json' })
    expect(() => classifySourceInput('legado://import/rss?src=' + encodeURIComponent(url))).toThrow('其他类型')
    expect(() => classifySourceInput('https://a:b@books.example')).toThrow('登录凭证')
  })

  it('成功的 HTTPS 直连只请求一次，直连受限时走现有带鉴权的下载代理', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('[]'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('[]'))
    vi.stubGlobal('fetch', fetch)
    const url = 'https://www.yckceo.com/yuedu/shuyuan/json/id/1.json'
    await expect(fetchSourceText(url)).resolves.toBe('[]')
    await expect(fetchSourceText(url)).resolves.toBe('[]')
    expect(fetch).toHaveBeenCalledTimes(3)
    const [proxied, options] = fetch.mock.calls[2]
    expect(new URL(proxied).searchParams.get('url')).toBe(url)
    expect(options.headers.Authorization).toBe('Bearer fixture-key')
  })

  it('Worker 只在允许的下载地址中跟随重定向', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://cdn.jsdelivr.net/gh/example/sources/book.json' } }))
      .mockResolvedValueOnce(new Response('[]'))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://unknown.example/book.json' } }))
    vi.stubGlobal('fetch', fetch)
    const dest = 'https://raw.githubusercontent.com/example/sources/main/book.json'
    const url = new URL('https://worker.example')
    url.searchParams.set('url', dest)
    const req = new Request(url, { headers: { Authorization: 'Bearer fixture-key' } })
    const env = { ACCESS_KEY: 'fixture-key' }
    expect((await worker.fetch(req, env)).status).toBe(200)
    expect((await worker.fetch(req, env)).status).toBe(403)
    expect(fetch.mock.calls.map(([target]) => target)).toEqual([dest, 'https://cdn.jsdelivr.net/gh/example/sources/book.json', dest])
  })
})

describe('书源去重', () => {
  const row = (id, url, options) => normalizeSource({ id, name: '示例', url, ...options })

  it('新建只写一个同地址书源，重复导入保留 ID 和停用状态', () => {
    const live = { ...row('original', 'https://books.example/catalog/#first', { enabled: false }), updatedAt: 20 }
    const duplicate = { ...row('duplicate', 'https://books.example/catalog'), updatedAt: 10 }
    const fromQr = row('from-qr', 'https://BOOKS.example/catalog/#second', { searchUrl: '/search' })
    const result = reconcileSources([live, duplicate], [fromQr, fromQr], { stamp: 30 })
    expect(result.duplicates.get(duplicate.id)).toBe(live.id)
    expect(result.rows).toEqual([expect.objectContaining({ id: live.id, enabled: false, searchUrl: '/search' })])
    expect(result).toMatchObject({ added: 0, updated: 1, skipped: 1, ids: [live.id] })

    const next = reconcileSources(result.rows, [fromQr], { stamp: 40 })
    expect(next).toMatchObject({ rows: [], added: 0, updated: 0, skipped: 1 })
  })

  it('默认源库不覆盖手动书源，而且保留有不同路径或类型的书源', () => {
    const existing = row('manual', 'https://books.example/a', { searchUrl: '/new' })
    const builtin = row('builtin', 'https://books.example/a/', { searchUrl: '/old' })
    const otherPath = row('other', 'https://books.example/b')
    const otherType = row('audio', 'https://books.example/a', { type: 1 })
    expect(sourceIdentity(existing)).toBe(sourceIdentity(builtin))
    const result = reconcileSources([existing], [builtin, otherPath, otherType], { stamp: 40, overwrite: false })
    expect(result.rows.map((source) => source.id)).toEqual(['other', 'audio'])
    expect(result).toMatchObject({ added: 2, updated: 0, skipped: 1 })
  })
})

describe('搜索相关度', () => {
  it('将晚返回的精确结果插到最上方，作者命中也优先于模糊结果', () => {
    const ordered = []
    const query = searchText('《遮 天》')
    for (const sample of [
      { name: '另一部小说', author: '大浪遮天' },
      { name: '医手遮天', author: '作者一' },
      { name: '遮天前传', author: '作者二' },
      { name: '某部小说', author: '遮天' },
      { name: '遮天', author: '辰东' }
    ]) {
      const rank = searchRank(query, sample)
      ordered.splice(resultPosition(ordered, rank), 0, rank)
    }
    expect(ordered.map(({ title }) => title)).toEqual(['遮天', '某部小说', '遮天前传', '医手遮天', '另一部小说'])
    expect(searchRank(query, { name: '《遮天》', author: '作者：辰东' }).key)
      .toBe(searchRank(query, { name: '遮天', author: '辰东' }).key)
  })
})
