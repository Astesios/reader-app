import puppeteer from 'puppeteer-core'

const url = process.argv[2] || 'https://astesios.github.io/reader-app/'
const out = process.argv[3] || '.shots/live.png'

const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null })
const page = await browser.newPage()
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
page.on('console', (m) => m.type() === 'error' && console.log('[console]', m.text()))

await page.goto(url, { waitUntil: 'networkidle0', timeout: 40000 })
const hasCards = await page
  .waitForSelector('#book-grid .book-card', { timeout: 20000 })
  .then(() => true)
  .catch(() => false)
console.log('book cards:', hasCards)
await new Promise((r) => setTimeout(r, 900))
await page.screenshot({ path: out })
console.log('shot', out)
await browser.disconnect()
