import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SourceEngine } from '../src/sources/engine.js'
import { requestSource } from '../src/sources/sourceRequest.js'
import worker from '../workers/source-proxy.js'

const settings = vi.hoisted(() => ({ proxyUrl: '', proxyKey: '' }))
vi.mock('../src/storage/repo.js', () => ({ getSettings: async () => settings }))

const appOrigin = 'https://astesios.github.io'
let workerOrigin
let session = 0
const site = 'books.example'
const env = { SOURCE_REQUEST_HOSTS: site, ACCESS_KEY: 'test-key' }

function callWorker(data, overrides = {}) {
  const request = new Request(`${workerOrigin}/source-request`, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-key', Origin: appOrigin },
    body: JSON.stringify(data)
  })
  return worker.fetch(request, { ...env, ...overrides })
}

beforeEach(() => {
  workerOrigin = `https://reader-${++session}.example`
  settings.proxyUrl = workerOrigin
  settings.proxyKey = env.ACCESS_KEY
  vi.stubGlobal('location', new URL(`${appOrigin}/reader-app/`))
})

afterEach(() => vi.unstubAllGlobals())

describe('PWA 书源请求', () => {
  it('能直连时不调用 Worker，也不在目标站返回 404 时重复请求', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('书名'))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
    vi.stubGlobal('fetch', fetch)

    await expect(requestSource(`https://${site}/search`)).resolves.toMatchObject({ text: '书名' })
    await expect(requestSource(`https://${site}/missing`)).rejects.toMatchObject({ kind: 'http' })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`https://${site}/search`, `https://${site}/missing`])
  })

  it('直连 CORS 失败时只调用一次 Worker，代理请求不转发源的授权头', async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(Response.json({ hosts: [site] }))
      .mockResolvedValueOnce(new Response('结果', { headers: { 'X-Reader-Source-URL': `https://${site}/search` } }))
    vi.stubGlobal('fetch', fetch)

    await expect(requestSource(`https://${site}/search`, { headers: { Authorization: 'source-token' } }))
      .resolves.toMatchObject({ text: '结果', url: `https://${site}/search` })
    expect(fetch).toHaveBeenCalledTimes(3)
    const [url, options] = fetch.mock.calls[2]
    expect(url).toBe(`${workerOrigin}/source-request`)
    expect(options.headers.Authorization).toBe('Bearer test-key')
    expect(options.body).not.toContain('source-token')
  })

  it('并行读取一次白名单，未列入的 HTTP 站点不会消耗代理请求额度', async () => {
    const fetch = vi.fn(async () => Response.json({ hosts: [site] }))
    vi.stubGlobal('fetch', fetch)
    const results = await Promise.allSettled([
      requestSource('http://first.example/search'),
      requestSource('http://second.example/search')
    ])
    expect(results.map(({ reason }) => reason.kind)).toEqual(['proxy', 'proxy'])
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${workerOrigin}/source-hosts`])
  })

  it('通过 Worker 完成静态 POST 搜索、详情、目录和正文', async () => {
    const requests = []
    vi.stubGlobal('fetch', async (raw, options) => {
      const url = new URL(raw)
      if (url.origin === workerOrigin) return worker.fetch(new Request(raw, options), env)
      requests.push([url.pathname, options.method, options.body])
      const responses = {
        '/search': { items: [{ name: '测试书', link: '/book' }] },
        '/book': { toc: '/toc' },
        '/toc': { chapters: [{ title: '第一章', link: '/chapter' }] },
        '/chapter': { content: '首章正文' }
      }
      return Response.json(responses[url.pathname])
    })
    const engine = new SourceEngine({
      url: `http://${site}`,
      searchUrl: '/search, {"method":"POST","body":"key={{key}}&page={{page}}"}',
      ruleSearch: { bookList: '@json:$.items[*]', name: '@json:$.name', bookUrl: '@json:$.link' },
      ruleBookInfo: { tocUrl: '@json:$.toc' },
      ruleToc: { chapterList: '@json:$.chapters[*]', chapterName: '@json:$.title', chapterUrl: '@json:$.link' },
      ruleContent: { content: '@json:$.content' }
    })

    const { items } = await engine.search('中文 & 字')
    expect(items[0].name).toBe('测试书')
    const { book } = await engine.bookInfo(items[0].bookUrl)
    const { chapters } = await engine.toc(book.tocUrl)
    await expect(engine.content(chapters[0].url)).resolves.toMatchObject({ text: '首章正文' })
    expect(requests).toEqual([
      ['/search', 'POST', 'key=%E4%B8%AD%E6%96%87%20%26%20%E5%AD%97&page=1'],
      ['/book', 'GET', null],
      ['/toc', 'GET', null],
      ['/chapter', 'GET', null]
    ])
  })

  it('搜索结果的详情链接缺失时不会生成可加入书架的条目', async () => {
    const fetch = vi.fn(async () => Response.json({ items: [{ name: '测试书' }] }))
    vi.stubGlobal('fetch', fetch)
    const engine = new SourceEngine({
      url: `https://${site}`,
      searchUrl: '/search?q={{key}}',
      ruleSearch: { bookList: '$.items[*]', name: '$.name', bookUrl: '$.missing' }
    })
    await expect(engine.search('测试')).rejects.toThrow('详情链接无效')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('请求规则需要脚本时在发请求前报告错误', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const engine = new SourceEngine({ url: `https://${site}`, searchUrl: '/search?q={{java.url(key)}}' })
    await expect(engine.search('测试')).rejects.toThrow('不支持的模板表达式')
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('Worker 路由', () => {
  it('拒绝未配置口令、未知书站和跨站跳转', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, {
      status: 302,
      headers: { Location: 'https://other.example/private' }
    }))
    vi.stubGlobal('fetch', fetch)

    expect((await callWorker({ url: `https://${site}`, method: 'GET' }, { ACCESS_KEY: '' })).status).toBe(401)
    expect((await callWorker({ url: 'https://other.example', method: 'GET' })).status).toBe(403)
    expect((await callWorker({ url: `https://${site}`, method: 'GET' })).status).toBe(403)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('仍支持原来的 JSON 下载接口，也允许合集路径', async () => {
    const fetch = vi.fn(async () => Response.json({ name: '测试源' }))
    vi.stubGlobal('fetch', fetch)
    for (const path of ['/yuedu/shuyuan/json/id/1.json', '/yuedu/shuyuans/json/id/1355.json']) {
      const url = new URL(workerOrigin)
      url.searchParams.set('url', `https://www.yckceo.com${path}`)
      const result = await worker.fetch(new Request(url, { headers: { Authorization: 'Bearer test-key' } }), env)
      expect(result.status).toBe(200)
      expect(await result.json()).toEqual({ name: '测试源' })
    }
  })
})
