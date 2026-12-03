import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages 项目站点默认挂在 /<repo>/ 下。
// 本地开发可用 VITE_BASE=/ 覆盖，部署时保持与仓库名一致。
const base = process.env.VITE_BASE || '/reader-app/'

export default defineConfig({
  base,
  build: {
    target: 'safari15',
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('jszip')) return 'zip'
            if (id.includes('dexie')) return 'db'
            if (id.includes('dompurify')) return 'sanitize'
            if (id.includes('qrcode') || id.includes('jsqr')) return 'qr'
            return 'vendor'
          }
        }
      }
    }
  },
  plugins: [
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'prompt',
      injectRegister: null,
      manifest: {
        name: '阅间 · 阅读器',
        short_name: '阅间',
        description: '把喜欢的故事，慢慢读完。本地优先的 iPhone 阅读器。',
        lang: 'zh-CN',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F6F4EF',
        theme_color: '#F6F4EF',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2,json}'],
        // 书源库按需拉取，不进入应用外壳预缓存（避免首屏被大 JSON 拖慢）
        globIgnores: ['**/sources/**'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024
      },
      devOptions: { enabled: false }
    })
  ],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js']
  }
})
