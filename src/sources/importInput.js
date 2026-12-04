/** 将扫码、粘贴和链接导入统一为 JSON 文本或 HTTP(S) 下载地址。 */
export function classifySourceInput(raw) {
  let text = String(raw ?? '').trim()
  if (!text) throw new Error('内容为空')

  if (/^yuedu:\/\//i.test(text)) text = text.slice('yuedu://'.length).trim()
  if (/^(?:%7b|%5b|https?%3a)/i.test(text)) {
    try {
      text = decodeURIComponent(text).trim()
    } catch {
      throw new Error('书源二维码中的内容编码无效')
    }
  }
  if (/^legado:\/\//i.test(text)) {
    const link = new URL(text)
    if (link.hostname !== 'import' || !/^\/(?:booksource|auto)\/?$/i.test(link.pathname)) {
      throw new Error('这是其他类型的阅读导入码，请使用书源二维码')
    }
    text = (link.searchParams.get('src') || link.searchParams.get('url') || '').trim()
    if (!text) throw new Error('书源二维码缺少下载地址')
  }

  if (/^https?:\/\//i.test(text)) {
    let url
    try {
      url = new URL(text)
    } catch {
      throw new Error('二维码中的书源链接无效')
    }
    if (url.username || url.password) throw new Error('书源下载链接不能包含登录凭证')
    const blob = url.hostname === 'github.com' && /^\/([^/]+\/[^/]+)\/blob\/(.+)$/.exec(url.pathname)
    if (blob) {
      url.hostname = 'raw.githubusercontent.com'
      url.pathname = `/${blob[1]}/${blob[2]}`
      url.search = ''
    }
    if (['www.yckceo.com', 'raw.githubusercontent.com', 'cdn.jsdelivr.net'].includes(url.hostname)) url.protocol = 'https:'
    url.hash = ''
    return { url: url.href }
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    throw new Error('二维码不是可导入的书源 JSON 或 HTTP(S) 链接')
  }
  return { text }
}
