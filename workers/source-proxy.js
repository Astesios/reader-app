/**
 * 阅间书源下载代理（Cloudflare Worker）
 *
 * 用途：只代理「下载书源 JSON」，不代理书源的搜索/正文请求，
 *       因此不会接触书源里的 X-MY-SRC 授权 Token。
 *
 * 安全要点：
 *  - Authorization: Bearer <ACCESS_KEY>，口令不进 URL、不进日志
 *  - 目标域名精确匹配 + 路径前缀白名单
 *  - 只允许 GET；redirect: manual 防 SSRF 跳转
 *  - 超时 12s、响应上限 3MB
 *  - CORS 只回显自己的站点
 *
 * 部署见 docs/worker代理.md
 */

const ALLOWED_HOSTS = new Set(['www.yckceo.com'])
const ALLOWED_PATHS = ['/yuedu/shuyuan/json/']
const ALLOWED_ORIGIN = 'https://astesios.github.io'
const MAX_BYTES = 3 * 1024 * 1024
const TIMEOUT_MS = 12000
const USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin')
    const headers = cors(origin)

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (request.method !== 'GET') return text('Method Not Allowed', 405, headers)

    if (!safeEqual(request.headers.get('Authorization') || '', `Bearer ${env.ACCESS_KEY || ''}`)) {
      return text('Unauthorized', 401, headers)
    }

    const raw = new URL(request.url).searchParams.get('url')
    if (!raw) return text('missing url', 400, headers)

    let target
    try {
      target = new URL(raw)
    } catch {
      return text('bad url', 400, headers)
    }

    if (target.protocol !== 'https:') return text('https only', 400, headers)
    if (!ALLOWED_HOSTS.has(target.hostname)) return text('host not allowed', 403, headers)
    if (!ALLOWED_PATHS.some((p) => target.pathname.startsWith(p))) {
      return text('path not allowed', 403, headers)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      const upstream = await fetch(target.toString(), {
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json,text/plain' }
      })

      const declared = Number(upstream.headers.get('content-length') || 0)
      if (declared > MAX_BYTES) return text('too large', 413, headers)

      const buf = await upstream.arrayBuffer()
      if (buf.byteLength > MAX_BYTES) return text('too large', 413, headers)

      return new Response(buf, {
        status: upstream.status,
        headers: {
          ...headers,
          'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        }
      })
    } catch {
      return text('upstream failed', 502, headers)
    } finally {
      clearTimeout(timer)
    }
  }
}

function cors(origin) {
  const base = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization',
    'Access-Control-Max-Age': '600'
  }
  // 只回显自己的站点；其它 Origin 不给 ACAO，浏览器会拒绝读取
  return origin === ALLOWED_ORIGIN ? { ...base, 'Access-Control-Allow-Origin': origin } : base
}

function text(message, status, headers) {
  return new Response(message, {
    status,
    headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }
  })
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
