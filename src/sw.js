import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching'

// 由 vite-plugin-pwa 在构建时注入预缓存清单
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

// prompt 模式：等待用户确认后，由页面发消息激活新版本。
// workbox-window 的 messageSkipWaiting() 发送的是 { type: 'SKIP_WAITING' } 对象，
// 这里同时兼容字符串形式，否则新版本会一直卡在 waiting，更新横幅反复弹出。
self.addEventListener('message', (event) => {
  const data = event.data
  if (data === 'SKIP_WAITING' || data?.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  // 旧版本 APP-SHELL 缓存由 workbox-precaching 的 cleanupOutdatedCaches 处理；
  // IndexedDB 中的书籍与用户数据不会被触碰。
  // 必须在 activate 事件内直接调用 clients.claim()，首次安装后页面才会被接管。
  event.waitUntil(self.clients.claim())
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
