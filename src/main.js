import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'
import './styles/pages.css'
import './styles/reader.css'

import { mergeSources } from './storage/repo.js'
import { purgeDemoData } from './data/purgeDemo.js'
import { parseHash, startRouter, navigate, currentPath } from './app/router.js'
import { renderTabbar, bindTabbar } from './ui/tabbar.js'
import { renderShelf, mountShelf } from './pages/shelf.js'
import { renderSourcesShell, mountSources } from './pages/sources.js'
import { renderHistoryShell, mountHistory } from './pages/history.js'
import { renderMeShell, mountMe } from './pages/me.js'
import { renderSearch } from './pages/search.js'
import { renderDetail } from './pages/detail.js'
import { mountReader } from './pages/reader.js'
import { registerServiceWorker } from './offline/register.js'
import { seedDefaultSources } from './sources/seeder.js'
import { toast } from './ui/feedback.js'
import { icon } from './ui/icons.js'
import { esc } from './ui/dom.js'

const app = document.getElementById('app')
let disposeReader = null
let readerMount = null
let renderSeq = 0

const PAGES = {
  '/sources': [renderSourcesShell, mountSources],
  '/history': [renderHistoryShell, mountHistory],
  '/me': [renderMeShell, mountMe]
}
const TAB_PATHS = ['/shelf', '/sources', '/history', '/me']

async function render() {
  // 快速连点 Tab 时，只有最后一次渲染生效，避免叠加入场延迟
  const seq = ++renderSeq
  const { path, params } = parseHash()

  readerMount?.abort()
  readerMount = null
  const previousReader = disposeReader
  disposeReader = null
  await previousReader?.()
  if (seq !== renderSeq) return

  // 阅读器全屏，不显示 TabBar
  if (path.startsWith('/read/')) {
    const controller = new AbortController()
    readerMount = controller
    const bookId = path.split('/')[2]
    app.innerHTML = ''
    try {
      const dispose = await mountReader(app, { bookId, chapter: params.c, signal: controller.signal })
      if (seq === renderSeq) disposeReader = dispose
      else await dispose?.()
    } catch (error) {
      if (!controller.signal.aborted) {
        app.innerHTML = `<div class="empty" style="padding-top:120px">${icon('info')}<p>${esc(error.message)}</p></div>`
      }
    }
    return
  }

  // 旧页面先淡出，避免内容瞬间被替换
  const oldView = app.querySelector('#view')
  if (oldView) {
    oldView.classList.add('is-leaving')
    await new Promise((resolve) => setTimeout(resolve, 120))
    if (seq !== renderSeq) return
  }

  app.innerHTML = `
    <div class="view scroll" id="view"></div>
    <div id="tabbar-slot"></div>
  `
  const view = app.querySelector('#view')
  const tab = TAB_PATHS.find((p) => path === p || path.startsWith(p + '/'))
  app.querySelector('#tabbar-slot').innerHTML = renderTabbar(tab || '/shelf')
  bindTabbar(app, navigate)

  try {
    if (path === '/' || path === '/shelf') {
      view.innerHTML = renderShelf()
      await mountShelf(view)
    } else if (PAGES[path]) {
      const [shell, mount] = PAGES[path]
      view.innerHTML = shell()
      await mount(view, params)
    } else if (path === '/search') {
      await renderSearch(view)
    } else if (path.startsWith('/book/')) {
      await renderDetail(view, { id: path.split('/')[2] })
    } else {
      view.innerHTML = `<div class="empty" style="padding-top:140px">${icon('info')}<p>页面不存在</p>
        <button class="pill" id="go-home" style="margin-top:12px">回到书架</button></div>`
      view.querySelector('#go-home').addEventListener('click', () => navigate('/shelf'))
    }
  } catch (err) {
    console.error(err)
    view.innerHTML = `<div class="empty" style="padding-top:120px">${icon('info')}<p>${esc(
      err.message || '页面加载失败'
    )}</p></div>`
  }
}

async function boot() {
  // 先排入一次只修改重复书源的事务，再读取页面数据。
  const preparedSources = mergeSources().catch((err) => console.warn('书源整理失败', err))
  // 先渲染骨架，避免首屏等待数据库造成白屏
  startRouter(render)
  registerServiceWorker()
  // 清掉历史版本预置的示例书，书架只保留真实数据
  purgeDemoData()
    .then((removed) => {
      if (removed) {
        toast(`已清理 ${removed} 本示例书`)
        if (currentPath() === '/shelf') render()
      }
    })
    .catch((err) => console.warn('清理示例数据失败', err))

  // 首次启动导入默认书源（后台执行，不阻塞首屏）
  preparedSources.then(() => seedDefaultSources())
    .then((result) => {
      if (result.seeded) {
        toast(`已导入 ${result.seeded} 个默认书源`)
        if (currentPath() === '/sources') render()
      }
    })
    .catch((err) => {
      console.warn('默认书源导入失败', err)
      toast('默认书源下载失败，可在「书源 → + → 内置源库」手动重试', 3600)
    })
}

boot()
