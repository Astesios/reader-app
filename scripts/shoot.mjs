import puppeteer from 'puppeteer-core'
import fs from 'node:fs'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/reader-app/'
const OUT = process.env.SHOT_DIR || '.shots'
const ROUTES = [
  ['shelf', ''],
  ['sources', '#/sources'],
  ['history', '#/history'],
  ['me', '#/me'],
  ['detail', '#/book/demo-changye'],
  ['reader', '#/read/demo-changye']
]

fs.mkdirSync(OUT, { recursive: true })

const browserURL = process.env.CHROME_URL || 'http://127.0.0.1:9333'
const browser = await puppeteer.connect({ browserURL, defaultViewport: null })
const page = await browser.newPage()
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text())
})
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
page.on('requestfailed', (r) => console.log('[reqfail]', r.url(), r.failure()?.errorText))

for (const [name, hash] of ROUTES) {
  await page.goto(BASE + hash, { waitUntil: 'networkidle0', timeout: 30000 }).catch((e) => console.log('[goto]', name, e.message))
  if (name === 'shelf') {
    await page.waitForSelector('#book-grid .book-card', { timeout: 12000 }).catch(() => console.log('[warn] 书架未出现书籍卡片'))
  }
  if (name === 'reader') {
    await page.waitForSelector('.reader-content p', { timeout: 12000 }).catch(() => console.log('[warn] 阅读页未渲染正文'))
  }
  await new Promise((r) => setTimeout(r, 600))
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log('shot', name)
}

// 阅读器菜单与设置面板
await page.goto(BASE + '#/read/demo-changye', { waitUntil: 'networkidle0' })
await page.waitForSelector('.reader-content p', { timeout: 12000 }).catch(() => {})
await page.mouse.click(195, 420)
await new Promise((r) => setTimeout(r, 400))
await page.screenshot({ path: `${OUT}/reader-menu.png` })
await page.click('#reader-settings').catch(() => {})
await new Promise((r) => setTimeout(r, 700))
await page.screenshot({ path: `${OUT}/reader-settings.png` })
console.log('shot reader-menu / reader-settings')

// 额外：书架滚动到底，检查 tabbar 遮挡与第二行
await page.goto(BASE, { waitUntil: 'networkidle0' })
await page.waitForSelector('#book-grid .book-card', { timeout: 12000 }).catch(() => {})
await page.evaluate(() => {
  const v = document.querySelector('#view')
  if (v) v.scrollTop = 420
})
await new Promise((r) => setTimeout(r, 500))
await page.screenshot({ path: `${OUT}/shelf-scrolled.png` })
console.log('shot shelf-scrolled')

await browser.disconnect()
