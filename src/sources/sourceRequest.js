import { getSettings } from '../storage/repo.js'
import { assertRequestActive, FetchError, fetchTextResponse } from './fetcher.js'

const HOSTS_TTL_MS = 10 * 60 * 1000
let hostCache

/** 普通 HTTPS 请求优先直连。跨域 POST 仅对代理允许的站点直接走 Worker。 */
export async function requestSource(target, options = {}) {
  assertRequestActive(options.signal)
  const url = new URL(target)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FetchError('url', '书源地址必须使用 HTTP 或 HTTPS', target)
  }
  const localOrigin = globalThis.location?.origin
  const mixedContent = globalThis.location?.protocol === 'https:' && url.protocol === 'http:'
  const crossOriginPost = options.method === 'POST' && url.origin !== localOrigin
  const direct = { ...options, retries: 0 }

  if (mixedContent || crossOriginPost) {
    const proxy = await findProxy(url).catch((error) => {
      if (mixedContent) throw error
      return null
    })
    assertRequestActive(options.signal)
    if (proxy) return requestViaWorker(url, direct, proxy)
    if (mixedContent) throw new FetchError('proxy', 'HTTP 书源需要配置允许该域名的代理', target)
  }

  try {
    return await fetchTextResponse(url.href, direct)
  } catch (error) {
    assertRequestActive(options.signal)
    if (error.kind !== 'cors' || options.method === 'POST') throw error
    const proxy = await findProxy(url)
    assertRequestActive(options.signal)
    if (!proxy) throw error
    return requestViaWorker(url, direct, proxy)
  }
}

async function findProxy(target) {
  const settings = await getSettings()
  const key = String(settings.proxyKey || '').trim()
  if (!settings.proxyUrl || !key) return null
  let base
  try {
    base = new URL(settings.proxyUrl)
  } catch {
    throw new FetchError('proxy', '下载代理地址无效', target.origin)
  }
  if (base.protocol !== 'https:' || base.username || base.password) {
    throw new FetchError('proxy', '下载代理必须使用 HTTPS 地址', target.origin)
  }
  base.search = ''
  base.hash = ''
  base.pathname = `${base.pathname.replace(/\/$/, '')}/`

  const id = base.href
  if (hostCache?.id !== id || hostCache.key !== key || hostCache.expiresAt <= Date.now()) {
    const entry = { id, key, expiresAt: Date.now() + HOSTS_TTL_MS }
    entry.hosts = fetchTextResponse(new URL('source-hosts', base).href, {
      headers: { Authorization: `Bearer ${key}` },
      retries: 0,
      timeout: 6000
    }).then(({ text }) => {
      const { hosts } = JSON.parse(text)
      if (!Array.isArray(hosts)) throw new Error('Invalid proxy capabilities')
      return new Set(hosts)
    }).catch(() => {
      entry.expiresAt = Date.now() + 30000
      throw new FetchError('proxy', '无法读取代理的书源域名列表，请检查 Worker 版本和代理设置', id)
    })
    hostCache = entry
  }
  return (await hostCache.hosts).has(target.hostname) ? { base, key } : null
}

async function requestViaWorker(target, options, proxy) {
  const sourceHeaders = new Headers(options.headers)
  const response = await fetchTextResponse(new URL('source-request', proxy.base).href, {
    method: 'POST',
    timeout: 15000,
    retries: 0,
    encoding: options.encoding,
    signal: options.signal,
    headers: { Authorization: `Bearer ${proxy.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: target.href,
      method: options.method || 'GET',
      accept: sourceHeaders.get('accept'),
      contentType: sourceHeaders.get('content-type'),
      body: options.body ?? null
    })
  })
  const upstreamUrl = response.headers.get('x-reader-source-url')
  if (!upstreamUrl) throw new FetchError('proxy', '当前 Worker 未提供书源请求接口', target.href)
  return { text: response.text, url: upstreamUrl }
}
