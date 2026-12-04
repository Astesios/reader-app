import { getSettings } from '../storage/repo.js'
import { FetchError, fetchText } from './fetcher.js'

/** 下载书源 JSON 优先直连，无法读取时再使用已配置的代理。 */
export async function fetchSourceText(target) {
  const options = { timeout: 9000, retries: 0 }
  try {
    if (globalThis.location?.protocol === 'https:' && new URL(target).protocol === 'http:') {
      throw new FetchError('cors', 'HTTPS 页面无法直连此 HTTP 下载地址', target)
    }
    return await fetchText(target, options)
  } catch (error) {
    let hint = error.message
    if (error.kind === 'cors' || error.kind === 'timeout') {
      const settings = await getSettings()
      const proxy = String(settings.proxyUrl || '').trim()
      const key = String(settings.proxyKey || '').trim()
      hint = '可在「我的 → 下载代理」配置后重试，或下载 JSON 再用「导入 JSON 文件」添加。'
      if (proxy && key) {
        try {
          const url = new URL(proxy)
          if (url.protocol !== 'https:' || url.username || url.password) throw new Error('代理必须使用 HTTPS 地址')
          url.searchParams.set('url', target)
          return await fetchText(url.href, { ...options, timeout: 16000, headers: { Authorization: `Bearer ${key}` } })
        } catch (proxyError) {
          hint = `代理也未能读取：${proxyError.message}。可检查「我的 → 下载代理」。`
        }
      }
    }
    const failure = new Error(`无法读取该书源链接：${hint}`)
    failure.sourceUrl = target
    failure.kind = error.kind
    throw failure
  }
}
