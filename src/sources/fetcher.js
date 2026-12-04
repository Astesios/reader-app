export class FetchError extends Error {
  constructor(kind, message, url) {
    super(message)
    this.name = 'FetchError'
    this.kind = kind
    this.url = url
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 拉取文本资源，处理编码、超时、重试与可诊断错误。
 * 纯前端无法绕过 CORS：这里的错误会明确区分「跨域被拒」与「站点不可达」。
 */
export async function fetchText(url, options) {
  return (await fetchTextResponse(url, options)).text
}

export async function fetchTextResponse(url, options = {}) {
  const {
    headers = {},
    timeout = 15000,
    retries = 1,
    encoding = null,
    method = 'GET',
    body = null,
    signal
  } = options

  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    assertRequestActive(signal)
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(cancel, timeout)
    try {
      const res = await fetch(url, {
        method,
        body,
        headers: {
          Accept: 'text/html,application/json,text/plain,*/*',
          ...headers
        },
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      })
      if (!res.ok) {
        const proxyError = res.headers.get('x-reader-proxy-error')
        throw new FetchError(proxyError ? 'proxy' : 'http', proxyError || `站点返回 HTTP ${res.status}`, url)
      }
      const buffer = await res.arrayBuffer()
      assertRequestActive(signal)
      const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4096))
      const charset = encoding || charsetOf(res.headers.get('content-type')) || sniffCharset(new TextDecoder().decode(head))
      const text = decodeBuffer(buffer, charset)
      return { text, url: res.url || url, headers: res.headers }
    } catch (err) {
      assertRequestActive(signal)
      lastError = err
      if (err.name === 'AbortError') {
        lastError = new FetchError('timeout', '请求超时', url)
      } else if (err instanceof FetchError) {
        // HTTP 错误不重试
        throw err
      } else if (err instanceof TypeError) {
        lastError = new FetchError(
          'cors',
          '无法访问该书源：跨域被拒绝或站点不可达',
          url
        )
      }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
    if (attempt < retries) await sleep(400 * (attempt + 1))
  }
  throw lastError
}

export function assertRequestActive(signal) {
  if (signal?.aborted) throw signal.reason || new DOMException('请求已取消', 'AbortError')
}

function charsetOf(contentType) {
  const m = /charset=([\w-]+)/i.exec(contentType || '')
  return m ? m[1].toLowerCase() : null
}

export function decodeBuffer(buffer, encoding = 'utf-8') {
  const bytes = new Uint8Array(buffer)
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  try {
    return new TextDecoder(encoding || 'utf-8', { fatal: false }).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

/** 从 HTML 头部探测编码（GBK 站点常见） */
export function sniffCharset(html) {
  const m = /<meta[^>]+charset=["']?([\w-]+)/i.exec(String(html).slice(0, 4096))
  return m ? m[1].toLowerCase() : null
}

/** 简易限速：同一书源两次请求之间至少间隔 ms */
export function rateLimiter(ms = 400) {
  let last = 0
  return async () => {
    const wait = ms - (Date.now() - last)
    if (wait > 0) await sleep(wait)
    last = Date.now()
  }
}
