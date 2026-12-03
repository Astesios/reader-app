/**
 * 书源导入诊断：验证「链接导入」的 CORS 提示与「扫码」在无摄像头时的降级入口。
 * 用法：先 npm run build && npm run preview，再 node scripts/check-import.mjs
 */
import puppeteer from 'puppeteer-core'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/reader-app/'
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-gpu'],
  protocolTimeout: 30000
})
const page = await browser.newPage()
page.setDefaultTimeout(15000)
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
page.on('pageerror', (e) => console.log('[pageerror]', e.message))

await page.goto(BASE + '#/sources', { waitUntil: 'domcontentloaded' })
await new Promise((r) => setTimeout(r, 2000))

// 1. 链接导入：目标站点无 CORS，应该给出可操作的错误
await page.click('#source-add')
await new Promise((r) => setTimeout(r, 800))
await page.evaluate(() => document.querySelector('.sheet[data-open="true"] [data-act="link"]').click())
await new Promise((r) => setTimeout(r, 800))
await page.type('.sheet[data-open="true"] input', 'https://www.yckceo.com/yuedu/shuyuan/json/id/8204.json')
await page.evaluate(() => document.querySelector('.sheet[data-open="true"] .primary-btn').click())
await new Promise((r) => setTimeout(r, 7000))
const toast = await page.$$eval('.toast', (els) => els.map((e) => e.textContent.trim()).pop() || '(无 toast)')
console.log('链接导入提示:', toast)
await page.screenshot({ path: '.shots/import-error.png' })

// 2. 扫码：无摄像头时应降级
await page.keyboard.press('Escape')
await new Promise((r) => setTimeout(r, 600))
await page.click('#source-add')
await new Promise((r) => setTimeout(r, 900))
await page.evaluate(() => document.querySelector('.sheet[data-open="true"] [data-act="scan"]').click())
await new Promise((r) => setTimeout(r, 2500))
const status = await page.$eval('#scan-status', (el) => el.textContent.trim()).catch(() => '(无状态)')
const actions = await page.$$eval('.scan-actions .scan-action', (els) => els.map((e) => e.textContent.trim()))
console.log('扫码状态:', status)
console.log('替代入口:', actions.join(' / '))
await page.screenshot({ path: '.shots/scan-sheet.png' })

await browser.close()
