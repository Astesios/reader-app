import puppeteer from 'puppeteer-core'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/reader-app/'
const results = []
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: Boolean(cond), extra })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}

const browser = await puppeteer.connect({ browserURL: process.env.CHROME_URL || 'http://127.0.0.1:9333', defaultViewport: null })
const page = await browser.newPage()
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))

await page.goto(BASE, { waitUntil: 'networkidle0' })
await page.waitForSelector('#book-grid .book-card', { timeout: 12000 })

// 1. 书架渲染 6 本示例书
let cards = await page.$$eval('#book-grid .book-card', (els) => els.length)
ok('书架渲染 6 本示例书', cards === 6, `count=${cards}`)

// 2. 继续阅读卡文案与设计稿一致
const cardTitle = await page.$eval('.continue-title', (el) => el.textContent.replace(/\s+/g, ''))
ok('继续阅读卡标题一致', cardTitle.includes('在故事里') && cardTitle.includes('找到自己的时间'), cardTitle)

// 3. 筛选切换
await page.click('[data-filter="finished"]')
await new Promise((r) => setTimeout(r, 400))
cards = await page.$$eval('#book-grid .book-card', (els) => els.length)
ok('「已读完」筛选为空态', cards === 0, `count=${cards}`)
await page.click('[data-filter="all"]')
await new Promise((r) => setTimeout(r, 400))

// 4. 进入详情
await page.click('.book-card')
await page.waitForSelector('.detail-info h1', { timeout: 8000 })
const detailTitle = await page.$eval('.detail-info h1', (el) => el.textContent.trim())
ok('详情页标题正确', detailTitle === '长夜余火', detailTitle)
const tocCount = await page.$$eval('.detail-toc .toc-item', (els) => els.length)
ok('详情页目录渲染', tocCount > 0, `chapters=${tocCount}`)

// 5. 进入阅读器
await page.click('#detail-read')
await page.waitForSelector('.reader-content p', { timeout: 10000 })
const firstPage = await page.$eval('#reader-pct', (el) => el.textContent)
await page.mouse.click(360, 420) // 右侧翻页
await new Promise((r) => setTimeout(r, 600))
const secondPage = await page.$eval('#reader-pct', (el) => el.textContent)
ok('阅读器翻页改变进度', firstPage !== secondPage, `${firstPage} -> ${secondPage}`)

// 6. 目录
await page.mouse.click(195, 420) // 中间呼出菜单
await new Promise((r) => setTimeout(r, 400))
await page.click('#reader-toc')
await page.waitForSelector('.toc-list', { timeout: 6000 })
const tocItems = await page.$$eval('.toc-list .toc-item', (els) => els.length)
ok('阅读器目录打开', tocItems > 0, `items=${tocItems}`)
await page.keyboard.press('Escape')
await new Promise((r) => setTimeout(r, 400))

// 7. 返回书架
await page.goto(BASE + '#/shelf', { waitUntil: 'networkidle0' })
await page.waitForSelector('#book-grid .book-card', { timeout: 8000 })
ok('返回书架正常', true)

// 8. 书源页空状态
await page.goto(BASE + '#/sources', { waitUntil: 'networkidle0' })
await page.waitForSelector('.empty', { timeout: 6000 })
const sourceEmpty = await page.$eval('.empty', (el) => el.textContent.includes('还没有书源'))
ok('书源页空状态正确', sourceEmpty)

// 9. 我的页存储信息
await page.goto(BASE + '#/me', { waitUntil: 'networkidle0' })
await page.waitForSelector('.profile-card', { timeout: 6000 })
const storage = await page.$eval('.storage-meta', (el) => el.textContent)
ok('我的页展示存储用量', /已用/.test(storage), storage.trim())

// 10. manifest 与图标可访问
const manifest = await page.evaluate(async () => {
  const res = await fetch('manifest.webmanifest')
  return { status: res.status, json: await res.json() }
})
ok('manifest 可访问且字段完整', manifest.status === 200 && manifest.json.name && manifest.json.icons.length >= 3, manifest.json.name)

// 11. 无运行时错误
ok('无控制台/页面错误', errors.length === 0, errors.slice(0, 3).join(' | '))

await browser.disconnect()
const failed = results.filter((r) => !r.pass)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exitCode = failed.length ? 1 : 0
