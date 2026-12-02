import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching'
import { clientsClaim } from 'workbox-core'

// 由 vite-plugin-pwa 在构建时注入预缓存清单
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

// prompt 模式：等待用户确认后，由页面发消息激活新版本
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  // 旧版本 APP-SHELL 缓存由 workbox-precaching 的 cleanupOutdatedCaches 处理；
  // IndexedDB 中的书籍与用户数据不会被触碰。
  event.waitUntil(clientsClaim())
})

// 离线导航回退到应用外壳
self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.mode !== 'navigate') return
  event.respondWith(
    fetch(req).catch(async () => {
      const cached = await caches.match(new URL('index.html', self.registration.scope).href)
      return cached || Response.error()
    })
  )
})

// 第三方书源请求按网络优先，不写入应用缓存
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin === location.origin) return
  event.respondWith(fetch(event.request))
})
