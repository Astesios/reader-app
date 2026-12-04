/** 阅间书源下载与在线请求代理。部署说明见 docs/worker代理.md。 */
const DOWNLOAD_PATHS = new Map([
  ['www.yckceo.com', ['/yuedu/shuyuan/json/', '/yuedu/shuyuans/json/']],
  ['raw.githubusercontent.com', ['/']],
  ['cdn.jsdelivr.net', ['/gh/']]
])
const ALLOWED_ORIGIN = 'https://astesios.github.io'
const MAX_BYTES = 3 * 1024 * 1024
const MAX_DOWNLOAD_BYTES = 12 * 1024 * 1024
const MAX_REQUEST_BYTES = 64 * 1024
const TIMEOUT_MS = 12000
const USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'
const REDIRECTS = new Set([301, 302, 303, 307, 308])

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin')
    const headers = cors(origin)
    const endpoint = new URL(request.url)
    const runtime = endpoint.pathname.endsWith('/source-request')
    const discovery = endpoint.pathname.endsWith('/source-hosts')

    try {
      if (origin && origin !== ALLOWED_ORIGIN) throw new ProxyError(403, 'Origin not allowed')
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
      if (request.method !== (runtime ? 'POST' : 'GET')) throw new ProxyError(405, 'Method not allowed')
      if (!env.ACCESS_KEY || !safeEqual(request.headers.get('Authorization') || '', `Bearer ${env.ACCESS_KEY}`)) {
        throw new ProxyError(401, 'Unauthorized')
      }

      if (discovery) {
        return Response.json({ hosts: [...sourceHosts(env)] }, { headers: { ...headers, 'Cache-Control': 'no-store' } })
      }
      if (runtime) return await forwardSource(request, env, headers)

      const target = parseTarget(endpoint.searchParams.get('url'))
      if (!isDownloadUrl(target)) throw new ProxyError(403, 'Download URL not allowed')
      return await forward(target, { headers: { Accept: 'application/json,text/plain' } }, headers, isDownloadUrl, MAX_DOWNLOAD_BYTES)
    } catch (error) {
      const known = error instanceof ProxyError
      const status = known ? error.status : error.name === 'AbortError' ? 504 : 502
      const message = known ? error.message : status === 504 ? 'Upstream timed out' : 'Upstream failed'
      return new Response(message, {
        status,
        headers: {
          ...headers,
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Reader-Proxy-Error': message,
          'Cache-Control': 'no-store'
        }
      })
    }
  }
}

function isDownloadUrl(url) {
  return url.protocol === 'https:' &&
    Boolean(DOWNLOAD_PATHS.get(url.hostname)?.some((prefix) => url.pathname.startsWith(prefix)))
}

function sourceHosts(env) {
  return new Set(String(env.SOURCE_REQUEST_HOSTS || '').toLowerCase().split(',').map((value) => value.trim()).filter(Boolean))
}

async function forwardSource(request, env, headers) {
  let payload
  try {
    payload = JSON.parse(new TextDecoder().decode(await readLimited(request, MAX_REQUEST_BYTES)))
  } catch (error) {
    if (error instanceof ProxyError) throw error
    throw new ProxyError(400, 'Invalid request JSON')
  }
  if (!payload || typeof payload !== 'object') throw new ProxyError(400, 'Invalid request JSON')

  const hosts = sourceHosts(env)
  const target = parseTarget(payload.url)
  if (!hosts.has(target.hostname)) throw new ProxyError(403, 'Source host not allowed')

  const method = payload.method
  if (method !== 'GET' && method !== 'POST') throw new ProxyError(405, 'Upstream method not allowed')
  if (payload.body != null && (method !== 'POST' || typeof payload.body !== 'string')) {
    throw new ProxyError(400, 'Invalid upstream body')
  }

  const upstreamHeaders = new Headers({ Accept: 'text/html,application/json,text/plain,*/*' })
  try {
    if (payload.accept) upstreamHeaders.set('Accept', payload.accept)
    if (method === 'POST' && payload.contentType) upstreamHeaders.set('Content-Type', payload.contentType)
  } catch {
    throw new ProxyError(400, 'Invalid upstream headers')
  }

  return forward(target, { method, body: payload.body, headers: upstreamHeaders }, headers, (url) => hosts.has(url.hostname))
}

async function forward(target, options, corsHeaders, allowsRedirect, maxBytes = MAX_BYTES) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    let method = options.method || 'GET'
    let body = options.body
    const headers = new Headers(options.headers)
    headers.set('User-Agent', USER_AGENT)
    for (let redirects = 0; ; redirects++) {
      const response = await fetch(target.href, { method, body, headers, signal: controller.signal, redirect: 'manual' })
      if (!REDIRECTS.has(response.status)) {
        const hasBody = ![204, 205, 304].includes(response.status)
        const data = hasBody ? await readLimited(response, maxBytes) : null
        return new Response(data, {
          status: response.status,
          headers: {
            ...corsHeaders,
            'Content-Type': response.headers.get('content-type') || 'application/octet-stream',
            'Cache-Control': 'no-store',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'X-Content-Type-Options': 'nosniff',
            'X-Reader-Source-URL': target.href
          }
        })
      }

      await response.body?.cancel()
      const location = response.headers.get('location')
      if (!location || redirects === 3) throw new ProxyError(502, 'Upstream redirect refused')
      const next = parseTarget(location, target)
      if (!allowsRedirect(next) || (method === 'POST' && next.origin !== target.origin)) {
        throw new ProxyError(403, 'Redirect target not allowed')
      }
      if (method === 'POST' && [301, 302, 303].includes(response.status)) {
        method = 'GET'
        body = null
        headers.delete('Content-Type')
      }
      target = next
    }
  } finally {
    clearTimeout(timer)
  }
}

function parseTarget(raw, base) {
  try {
    if (typeof raw !== 'string' || !raw.trim()) throw new Error('Missing URL')
    const url = new URL(raw, base)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
      throw new Error('Unsupported URL')
    }
    url.hash = ''
    return url
  } catch {
    throw new ProxyError(400, 'Invalid target URL')
  }
}

async function readLimited(message, limit) {
  if (Number(message.headers.get('content-length')) > limit) {
    await message.body?.cancel()
    throw new ProxyError(413, 'Payload too large')
  }
  const reader = message.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw new ProxyError(413, 'Payload too large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

class ProxyError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function cors(origin) {
  const headers = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Expose-Headers': 'X-Reader-Source-URL, X-Reader-Proxy-Error',
    'Access-Control-Max-Age': '600'
  }
  return origin === ALLOWED_ORIGIN ? { ...headers, 'Access-Control-Allow-Origin': origin } : headers
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
