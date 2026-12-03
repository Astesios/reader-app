import { getSettings } from '../storage/repo.js'
import { fetchText } from './fetcher.js'

/**
 * 拉取书源 JSON：优先走用户配置的下载代理，失败回退直连。
 *
 * 代理只用于「下载书源 JSON」，不代理书源运行时的搜索/正文请求，
 * 因此不会把 X-MY-SRC 之类的授权 Token 交给代理。
 * 代理地址与访问口令保存在本机 IndexedDB，不写进书源 JSON。
 */
export async function fetchSourceText(target) {
  const settings = await getSettings()
  const proxy = String(settings.proxyUrl || '').trim()
  const key = String(settings.proxyKey || '').trim()

  if (proxy) {
    const url = `${proxy}${proxy.includes('?') ? '&' : '?'}url=${encodeURIComponent(target)}`
    try {
      return await fetchText(url, {
        timeout: 20000,
        headers: key ? { Authorization: `Bearer ${key}` } : {}
      })
    } catch (proxyErr) {
      // 代理不可用时回退直连，仍失败则把两个原因一起给出
      try {
        return await fetchText(target, { timeout: 20000 })
      } catch (directErr) {
        const failure = new Error(
          `代理与直连都失败：${directErr.message}。可在「我的 → 下载代理」检查配置。`
        )
        failure.sourceUrl = target
        failure.kind = directErr.kind
        failure.proxyError = proxyErr
        throw failure
      }
    }
  }

  try {
    return await fetchText(target, { timeout: 20000 })
  } catch (err) {
    const hint =
      err.kind === 'cors'
        ? '该书源站点没有允许跨域读取。可在「我的 → 下载代理」配置后重试，或在浏览器打开链接下载 JSON 再用「导入 JSON 文件」添加。'
        : err.message
    const failure = new Error(`无法读取该书源链接：${hint}`)
    failure.sourceUrl = target
    failure.kind = err.kind
    throw failure
  }
}
