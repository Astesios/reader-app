import { toast } from '../ui/feedback.js'
import { icon } from '../ui/icons.js'

let banner = null

function showUpdateBanner(onUpdate) {
  if (banner) return
  banner = document.createElement('div')
  banner.className = 'update-banner'
  banner.innerHTML = `
    <span>${icon('refresh')}<em>有新版本可用</em></span>
    <button id="update-now">立即更新</button>
    <button id="update-later" aria-label="稍后">${icon('x')}</button>
  `
  document.body.appendChild(banner)
  requestAnimationFrame(() => banner.classList.add('show'))
  banner.querySelector('#update-now').addEventListener('click', async () => {
    banner.remove()
    banner = null
    // updateSW(true) 会在新版本接管页面（controlling）后自动刷新，无需手动 reload，
    // 手动 reload 会抢在新版本激活之前执行。
    await onUpdate()
  })
  banner.querySelector('#update-later').addEventListener('click', () => {
    banner.classList.remove('show')
    setTimeout(() => {
      banner?.remove()
      banner = null
    }, 300)
  })
}

/**
 * 注册 Service Worker（prompt 模式：新版本安装完成后提示，用户确认再激活）。
 * 开发环境或非安全来源下静默跳过。
 */
export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  if (!import.meta.env.PROD) return
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return

  try {
    const { registerSW } = await import('virtual:pwa-register')
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        showUpdateBanner(() => updateSW(true))
      },
      onOfflineReady() {
        toast('离线准备完成，可以断网启动')
      },
      onRegisteredSW(_url, registration) {
        window.__YUEJIAN_SW__ = registration
      },
      onRegisterError(err) {
        console.warn('Service Worker 注册失败', err)
      }
    })
  } catch (err) {
    console.warn('Service Worker 不可用', err)
  }
}

/** 供「我的」页展示离线准备状态 */
export async function offlineStatus() {
  const controlled = Boolean(navigator.serviceWorker?.controller)
  let cacheCount = 0
  try {
    const keys = await caches.keys()
    cacheCount = keys.length
  } catch {
    /* ignore */
  }
  return { controlled, cacheCount }
}
