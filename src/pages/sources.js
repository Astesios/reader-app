import { icon } from '../ui/icons.js'
import { esc, fmtPercent } from '../ui/dom.js'
import { toast, openSheet, pickFile } from '../ui/feedback.js'
import { navigate } from '../app/router.js'
import { listSources, mergeSources, deleteSource, now, setSettings } from '../storage/repo.js'
import { parseBookSources, validateSource, findJsRules } from '../sources/schema.js'
import { SourceEngine } from '../sources/engine.js'
import { classifySourceInput } from '../sources/importInput.js'
import { db } from '../storage/db.js'

let selectedSourceId = null

export function renderSourcesShell() {
  return `
    <div class="page page-enter with-tabbar">
      <header class="page-head">
        <div class="head-copy">
          <h1>书源</h1>
          <p class="head-sub">兼容「阅读」书源格式，直连站点</p>
        </div>
        <button class="btn-round-add" id="source-add" aria-label="导入书源">${icon('plus')}</button>
      </header>

      <div class="source-toolbar">
        <label class="search" style="padding:0 16px">
          ${icon('search')}
          <input id="source-filter" placeholder="筛选书源" autocomplete="off" />
        </label>
        <button class="icon-btn" id="source-scan" aria-label="扫码导入">${icon('qr')}</button>
      </div>

      <div id="source-list" style="margin-top:22px"></div>
      <section id="subscription-section" style="margin-top:26px"></section>
    </div>
  `
}

export async function mountSources(root, params = {}) {
  root.querySelector('#source-add').addEventListener('click', () => openImportSheet(root))
  root.querySelector('#source-scan').addEventListener('click', () => openScanSheet(root))
  const filter = root.querySelector('#source-filter')
  filter.addEventListener('input', () => paintSources(root, filter.value.trim()))
  if (params.import === 'qrcode') openScanSheet(root)
  await paintSources(root)
  await paintSubscriptions(root)
}

async function paintSources(root, keyword = '') {
  const box = root.querySelector('#source-list')
  const sources = await listSources()
  const items = sources.filter(
    (s) =>
      !keyword ||
      s.name.toLowerCase().includes(keyword.toLowerCase()) ||
      String(s.url).toLowerCase().includes(keyword.toLowerCase())
  )
  if (!items.length) {
    box.innerHTML = `<div class="empty">${icon('globe')}<p>${
      sources.length ? '没有匹配的书源' : '还没有书源。<br />点右上角导入，或先导入内置源库。'
    }</p>${sources.length ? '' : `<button class="pill" id="empty-builtin" style="margin-top:14px">导入内置源库</button>`}</div>`
    box.querySelector('#empty-builtin')?.addEventListener('click', () => openBuiltinSheet(root))
    return
  }
  const groups = new Map()
  for (const s of items) {
    const g = s.group || '未分组'
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g).push(s)
  }
  box.innerHTML = [...groups.entries()]
    .map(
      ([group, list]) => `<section class="source-group">
        <div class="source-group-title">${esc(group)} · ${list.length}</div>
        ${list
          .map((s) => {
            const js = findJsRules(s).length
            const searchJs = /^\s*@js\s*:/i.test(s.searchUrl || '')
            const badge = searchJs
              ? '<span class="source-badge warn">搜索需 JS</span>'
              : js
                ? `<span class="source-badge warn">${js} 条 JS</span>`
                : '<span class="source-badge">可用</span>'
            return `<button class="source-item" data-id="${esc(s.id)}" data-enabled="${s.enabled !== false}">
              <span class="source-glyph">${esc(String(s.name).slice(0, 1))}</span>
              <span class="source-main">
                <span class="source-name">${esc(s.name)}</span>
                <span class="source-url">${esc(hostOf(s.url))}</span>
              </span>
              ${badge}
            </button>`
          })
          .join('')}
      </section>`
    )
    .join('')

  box.querySelectorAll('.source-item').forEach((btn) =>
    btn.addEventListener('click', () => openSourceDetail(btn.dataset.id, root))
  )
}

function hostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/* ---------------- 导入 ---------------- */
function openImportSheet(root) {
  const body = document.createElement('div')
  body.innerHTML = `
    <button class="sheet-row" data-act="file">
      <span class="row-icon">${icon('file')}</span>
      <span class="row-main"><span class="row-title">导入 JSON 文件</span><span class="row-desc">支持单个书源或书源合集</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
    <button class="sheet-row" data-act="paste">
      <span class="row-icon">${icon('upload')}</span>
      <span class="row-main"><span class="row-title">粘贴书源内容</span><span class="row-desc">直接粘贴 Legado 书源 JSON</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
    <button class="sheet-row" data-act="scan">
      <span class="row-icon">${icon('qr')}</span>
      <span class="row-main"><span class="row-title">扫描二维码</span><span class="row-desc">相机或相册图片</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
    <button class="sheet-row" data-act="link">
      <span class="row-icon">${icon('globe')}</span>
      <span class="row-main"><span class="row-title">从链接导入</span><span class="row-desc">粘贴 JSON 地址，站点允许跨域时可直接读取</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
    <button class="sheet-row" data-act="builtin">
      <span class="row-icon">${icon('download')}</span>
      <span class="row-main"><span class="row-title">内置源库</span><span class="row-desc">随站点分发的固定书源，无需联网直连</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
    <button class="sheet-row" data-act="sub">
      <span class="row-icon">${icon('refresh')}</span>
      <span class="row-main"><span class="row-title">订阅书源合集</span><span class="row-desc">填写订阅地址，可随时刷新更新</span></span>
      <span class="row-end">${icon('chevronRight')}</span>
    </button>
  `
  const { close } = openSheet({ title: '导入书源', subtitle: '书源只保存在本机，不会上传', body })

  body.querySelector('[data-act="file"]').addEventListener('click', async () => {
    close()
    const files = await pickFile({ accept: '.json,application/json,text/plain' })
    if (!files.length) return
    for (const file of files) {
      try {
        await importText(await file.text(), root)
      } catch (err) {
        toast(`导入失败：${err.message}`)
      }
    }
  })
  body.querySelector('[data-act="paste"]').addEventListener('click', () => {
    close()
    const ta = document.createElement('textarea')
    ta.className = 'field'
    ta.placeholder = '粘贴书源 JSON…'
    ta.style.minHeight = '200px'
    const wrap = document.createElement('div')
    wrap.innerHTML = `<p style="font-size:12px;color:var(--muted);margin-bottom:10px">支持 Legado 单书源、数组或 {bookSources:[]} 合集</p>`
    wrap.appendChild(ta)
    const btn = document.createElement('button')
    btn.className = 'primary-btn'
    btn.style.marginTop = '14px'
    btn.textContent = '导入'
    wrap.appendChild(btn)
    const sheet2 = openSheet({ title: '粘贴书源', body: wrap })
    btn.addEventListener('click', async () => {
      try {
        await importText(ta.value, root)
        sheet2.close()
      } catch (err) {
        toast(`导入失败：${err.message}`)
      }
    })
  })
  body.querySelector('[data-act="scan"]').addEventListener('click', () => {
    close()
    openScanSheet(root)
  })
  body.querySelector('[data-act="link"]').addEventListener('click', () => {
    close()
    openLinkSheet(root)
  })
  body.querySelector('[data-act="builtin"]').addEventListener('click', () => {
    close()
    openBuiltinSheet(root)
  })
  body.querySelector('[data-act="sub"]').addEventListener('click', () => {
    close()
    openSubscriptionSheet(root)
  })
}

function importSummary(result) {
  const parts = []
  if (result.added) parts.push(`新增 ${result.added} 个书源`)
  if (result.updated) parts.push(`更新 ${result.updated} 个`)
  if (result.skipped) parts.push(`跳过 ${result.skipped} 个重复项`)
  return parts.join('，')
}

async function importText(raw, root, { notify = true } = {}) {
  const input = classifySourceInput(raw)
  let text = input.text
  if (input.url) {
    const { fetchSourceText } = await import('../sources/proxyFetch.js')
    text = await fetchSourceText(input.url)
  }

  let sources
  try {
    sources = parseBookSources(text)
  } catch (error) {
    if (input.url) error.sourceUrl = input.url
    throw error
  }

  const warnings = []
  const valid = sources.filter((source) => {
    if (source.ruleSearch?.bookList || source.ruleExplore?.bookList) return true
    warnings.push(`「${source.name}」缺少书籍列表规则`)
    return false
  })
  if (!valid.length) throw new Error(warnings[0] || '没有可导入的书源')

  const result = await mergeSources(valid)
  await paintSources(root)
  const message = importSummary(result)
  if (notify) toast(warnings.length ? `${message}，另有 ${warnings.length} 个源缺少规则` : message)
  return { ...result, message }
}

function openLinkSheet(root) {
  const wrap = document.createElement('div')
  wrap.innerHTML = `<p style="font-size:12px;color:var(--muted);margin-bottom:10px;line-height:1.7">粘贴书源 JSON 的地址。目标站点允许跨域时可以直接读取；不允许时请下载 JSON 文件再用「导入 JSON 文件」。</p>`
  const input = document.createElement('textarea')
  input.className = 'field'
  input.rows = 2
  input.placeholder = 'https://example.com/source.json'
  input.setAttribute('autocapitalize', 'off')
  input.setAttribute('autocorrect', 'off')
  input.setAttribute('spellcheck', 'false')
  wrap.appendChild(input)
  const btn = document.createElement('button')
  btn.className = 'primary-btn'
  btn.style.marginTop = '14px'
  btn.textContent = '导入'
  wrap.appendChild(btn)

  const download = document.createElement('div')
  download.className = 'scan-download'
  download.id = 'link-download'
  download.hidden = true
  download.style.marginTop = '10px'
  download.innerHTML = `
    <a class="scan-action primary" id="link-open" target="_blank" rel="noopener">${icon('download')}<span>浏览器打开下载</span></a>
    <button class="scan-action" id="link-copy">${icon('share')}<span>复制链接</span></button>
  `
  wrap.appendChild(download)
  const openLink = download.querySelector('#link-open')
  const copyBtn = download.querySelector('#link-copy')
  copyBtn.addEventListener('click', async () => {
    const target = copyBtn.dataset.url
    if (!target) return
    try {
      await navigator.clipboard.writeText(target)
      copyBtn.querySelector('span').textContent = '已复制'
      toast('链接已复制')
      setTimeout(() => (copyBtn.querySelector('span').textContent = '复制链接'), 1600)
    } catch {
      toast('复制失败，请长按链接手动复制')
    }
  })

  const { close } = openSheet({ title: '从链接导入', body: wrap })
  btn.addEventListener('click', async () => {
    const url = input.value.trim()
    if (!url) return toast('请填写链接')
    btn.textContent = '读取中…'
    btn.disabled = true
    download.hidden = true
    try {
      await importText(url, root)
      close()
    } catch (err) {
      toast(err.message, 5200)
      if (err.sourceUrl) {
        openLink.href = err.sourceUrl
        copyBtn.dataset.url = err.sourceUrl
        download.hidden = false
      }
    } finally {
      btn.textContent = '导入'
      btn.disabled = false
    }
  })
}

/* ---------------- 扫码 ---------------- */
async function openScanSheet(root) {
  const body = document.createElement('div')
  body.innerHTML = `
    <div class="scan-panel" data-state="scanning">
      <div class="scan-video" id="scan-video"></div>
      <div class="scan-feedback" data-kind="info" role="status" aria-live="polite">
        <span class="scan-feedback-icon" id="scan-icon">${icon('qr')}</span>
        <span class="scan-feedback-text" id="scan-status">正在启动相机…</span>
      </div>
      <div class="scan-download" id="scan-download" hidden>
        <a class="scan-action primary" id="scan-open" target="_blank" rel="noopener">
          ${icon('download')}<span>浏览器打开下载</span>
        </a>
        <button class="scan-action" id="scan-copy">
          ${icon('share')}<span>复制链接</span>
        </button>
      </div>
      <div class="scan-actions">
        <button class="scan-action primary" data-act="image">
          ${icon('file')}<span>从图片识别</span>
        </button>
        <button class="scan-action" data-act="link">
          ${icon('globe')}<span>链接导入</span>
        </button>
      </div>
    </div>
  `
  const camera = new AbortController()
  let closed = false
  let handled = false
  const { close } = openSheet({
    title: '扫描书源二维码',
    subtitle: '识别后自动导入，二维码通常在书源详情页',
    body,
    onClose: () => {
      closed = true
      camera.abort()
    }
  })

  const panel = body.querySelector('.scan-panel')
  const feedback = body.querySelector('.scan-feedback')
  const statusEl = body.querySelector('#scan-status')
  const iconEl = body.querySelector('#scan-icon')

  const setState = (state, { text, kind = 'info', iconName = 'qr', pulse = false } = {}) => {
    panel.dataset.state = state
    if (text != null) statusEl.textContent = text
    if (kind) feedback.dataset.kind = kind
    if (iconName) iconEl.innerHTML = icon(iconName)
    if (pulse) {
      iconEl.classList.remove('pop')
      // 强制重排以重播 pop
      void iconEl.offsetWidth
      iconEl.classList.add('pop')
    }
  }

  const downloadBox = body.querySelector('#scan-download')
  const openLink = body.querySelector('#scan-open')
  const copyBtn = body.querySelector('#scan-copy')

  const showDownload = (url) => {
    openLink.href = url
    copyBtn.dataset.url = url
    downloadBox.hidden = false
  }
  const hideDownload = () => {
    downloadBox.hidden = true
    openLink.removeAttribute('href')
    copyBtn.dataset.url = ''
  }

  copyBtn.addEventListener('click', async () => {
    const url = copyBtn.dataset.url
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      copyBtn.querySelector('span').textContent = '已复制'
      toast('链接已复制')
      setTimeout(() => (copyBtn.querySelector('span').textContent = '复制链接'), 1600)
    } catch {
      toast('复制失败，请长按链接手动复制')
    }
  })

  const handleText = async (text) => {
    if (closed || handled) return
    handled = true
    camera.abort()
    setState('importing', { text: '已识别，正在导入书源…', kind: 'info', iconName: 'layers' })
    hideDownload()
    try {
      const result = await importText(text, root, { notify: false })
      if (!closed) {
        setState('ok', { text: result.message, kind: 'ok', iconName: 'check', pulse: true })
        setTimeout(close, 1200)
      }
    } catch (err) {
      handled = false
      if (closed) return
      setState('error', { text: err.message, kind: 'error', iconName: 'info', pulse: true })
      if (err.sourceUrl) showDownload(err.sourceUrl)
    }
  }

  body.querySelector('[data-act="image"]').addEventListener('click', async () => {
    hideDownload()
    const files = await pickFile({ accept: 'image/*' })
    if (closed || handled || !files.length) return
    camera.abort()
    try {
      const { decodeQrFromImage } = await import('../ui/scan.js')
      const text = await decodeQrFromImage(files[0])
      if (!text) {
        setState('error', {
          text: '这张图片里没有识别到二维码，换一张清晰一点、正对的图片试试。',
          kind: 'error',
          iconName: 'info',
          pulse: true
        })
        return
      }
      await handleText(text)
    } catch (err) {
      setState('error', { text: `图片识别失败：${err.message}`, kind: 'error', iconName: 'info', pulse: true })
    }
  })

  body.querySelector('[data-act="link"]').addEventListener('click', () => {
    close()
    openLinkSheet(root)
  })
  try {
    const { scanQrCode } = await import('../ui/scan.js')
    if (closed || camera.signal.aborted) return
    setState('scanning', { text: '将二维码放入框内', kind: 'info', iconName: 'qr' })
    const text = await scanQrCode({ container: body.querySelector('#scan-video'), signal: camera.signal })
    if (closed || camera.signal.aborted) return
    if (!text) {
      setState('scanning', {
        text: '已关闭相机。可以从图片识别，或用链接导入。',
        kind: 'info',
        iconName: 'info'
      })
      return
    }
    await handleText(text)
  } catch (err) {
    if (closed || camera.signal.aborted) return
    setState('error', {
      text: `相机不可用：${err.message}。可以从图片识别，或用链接导入。`,
      kind: 'error',
      iconName: 'wifiOff',
      pulse: true
    })
  }
}
/* ---------------- 书源详情 ---------------- */
async function openSourceDetail(id, root) {
  const source = await db.sources.get(id)
  if (!source) return
  const issues = validateSource(source)
  const js = findJsRules(source)
  const body = document.createElement('div')
  body.innerHTML = `
    <div class="source-detail-meta">
      <p><span>地址</span>${esc(source.url)}</p>
      <p><span>分组</span>${esc(source.group || '未分组')}</p>
      <p><span>规则</span>搜索 ${countRules(source.ruleSearch)} · 详情 ${countRules(source.ruleBookInfo)} · 目录 ${countRules(source.ruleToc)} · 正文 ${countRules(source.ruleContent)}</p>
    </div>
    ${
      issues.length || /^\s*@js\s*:/i.test(source.searchUrl || '')
        ? `<div class="issue-box">${[
            ...issues.map((i) => `<p>${esc(i)}</p>`),
            /^\s*@js\s*:/i.test(source.searchUrl || '')
              ? '<p>搜索地址使用 JavaScript，阅间不执行脚本，这个源无法搜索。</p>'
              : ''
          ].join('')}</div>`
        : '<p style="font-size:13px;color:var(--green-ink);margin:6px 0 14px">规则结构完整</p>'
    }
    <button class="sheet-row" data-act="toggle">
      <span class="row-main"><span class="row-title">${source.enabled !== false ? '停用书源' : '启用书源'}</span></span>
      ${icon('refresh')}
    </button>
    <button class="sheet-row" data-act="share">
      <span class="row-main"><span class="row-title">分享书源二维码</span></span>
      ${icon('qr')}
    </button>
    <button class="sheet-row" data-act="delete" style="color:#9a5a4a">
      <span class="row-main"><span class="row-title">删除书源</span></span>
      ${icon('trash')}
    </button>
  `
  const { close } = openSheet({ title: source.name, subtitle: source.url, body })

  body.querySelector('[data-act="toggle"]').addEventListener('click', async () => {
    await db.sources.update(id, { enabled: source.enabled === false, updatedAt: now() })
    close()
    await paintSources(root)
  })
  body.querySelector('[data-act="share"]').addEventListener('click', async () => {
    close()
    await shareSourceQr(source)
  })
  body.querySelector('[data-act="delete"]').addEventListener('click', async () => {
    await deleteSource(id)
    close()
    await paintSources(root)
    toast('书源已删除')
  })
}

function countRules(group) {
  return Object.values(group || {}).filter(Boolean).length
}

async function shareSourceQr(source) {
  try {
    const QRCode = (await import('qrcode')).default
    const dataUrl = await QRCode.toDataURL(JSON.stringify(source.raw || source), {
      margin: 1,
      width: 420,
      color: { dark: '#2e4a3b', light: '#f6f4ef' }
    })
    const body = document.createElement('div')
    body.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:12px;padding:6px 0 12px">
      <img src="${dataUrl}" alt="书源二维码" style="width:240px;height:240px;border-radius:16px" />
      <p style="font-size:12px;color:var(--muted)">用另一台设备扫码，或截图保存</p>
    </div>`
    openSheet({ title: '分享书源', subtitle: source.name, body })
  } catch (err) {
    toast(`生成二维码失败：${err.message}`)
  }
}


/* ---------------- 订阅 ---------------- */
async function paintSubscriptions(root) {
  const box = root.querySelector('#subscription-section')
  if (!box) return
  const { listSubscriptions } = await import('../subscriptions/index.js')
  const subs = await listSubscriptions()
  if (!subs.length) {
    box.innerHTML = ''
    return
  }
  box.innerHTML = `
    <div class="source-group-title">订阅源 · ${subs.length}</div>
    ${subs
      .map(
        (sub) => `<div class="source-item" data-sub="${esc(sub.id)}" style="cursor:default">
          <span class="source-glyph">${icon('refresh')}</span>
          <span class="source-main">
            <span class="source-name">${esc(sub.name || sub.url)}</span>
            <span class="source-url">${sub.count || 0} 个书源 · ${sub.status === 'error' ? '上次刷新失败' : '上次刷新 ' + fmtTime(sub.lastFetchedAt)}</span>
          </span>
          <button class="source-badge" data-refresh="${esc(sub.id)}" style="border:0">刷新</button>
        </div>`
      )
      .join('')}
  `
  const { refreshSubscription } = await import('../subscriptions/index.js')
  box.querySelectorAll('[data-refresh]').forEach((btn) =>
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      const sub = subs.find((s) => s.id === btn.dataset.refresh)
      if (!sub) return
      btn.textContent = '刷新中'
      const result = await refreshSubscription(sub)
      btn.textContent = '刷新'
      toast(result.ok ? `已更新 ${result.count} 个书源` : `刷新失败：${result.message}`)
      await paintSources(root)
      await paintSubscriptions(root)
    })
  )
}

function fmtTime(ts) {
  if (!ts) return '从未'
  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function openSubscriptionSheet(root) {
  const wrap = document.createElement('div')
  wrap.innerHTML = `<p style="font-size:12px;color:var(--muted);margin-bottom:10px">订阅地址需允许跨域访问（如 GitHub raw）。</p>`
  const input = document.createElement('input')
  input.placeholder = 'https://raw.githubusercontent.com/.../sources.json'
  input.style.cssText =
    'width:100%;height:44px;border-radius:12px;border:1px solid var(--hairline);padding:0 12px;background:var(--surface);font-size:13px'
  wrap.appendChild(input)
  const btn = document.createElement('button')
  btn.className = 'primary-btn'
  btn.style.marginTop = '14px'
  btn.textContent = '订阅'
  wrap.appendChild(btn)
  const { close } = openSheet({ title: '订阅书源合集', body: wrap })
  btn.addEventListener('click', async () => {
    const url = input.value.trim()
    if (!url) return toast('请填写订阅地址')
    btn.textContent = '拉取中…'
    btn.disabled = true
    try {
      const { addSubscription } = await import('../subscriptions/index.js')
      const result = await addSubscription(url)
      close()
      toast(`已订阅，导入 ${result.count} 个书源`)
      await paintSources(root)
      await paintSubscriptions(root)
    } catch (err) {
      btn.textContent = '订阅'
      btn.disabled = false
      toast(`订阅失败：${err.message}`)
    }
  })
}


/* ---------------- 内置源库（构建期抓取，同源分发） ---------------- */
async function openBuiltinSheet(root) {
  const base = import.meta.env.BASE_URL || '/'
  let index
  try {
    const { fetchSourcePayload } = await import('../sources/payload.js')
    index = JSON.parse(await fetchSourcePayload(`${base}sources/index.json`, { timeout: 15000 }))
  } catch {
    toast('还没有内置源库：在 scripts/sources.json 配置后由 CI 生成')
    return
  }
  const items = index.sources || []
  if (!items.length) {
    toast('内置源库为空，先在 scripts/sources.json 添加书源')
    return
  }
  const body = document.createElement('div')
  body.innerHTML = items
    .map(
      (item, i) => `<button class="sheet-row" data-builtin="${i}">
        <span class="row-icon">${icon('globe')}</span>
        <span class="row-main">
          <span class="row-title">${esc(item.name)}</span>
          <span class="row-desc">${item.count || 0} 个书源${item.note ? ' · ' + esc(item.note) : ''}</span>
        </span>
        <span class="row-end">${icon('download')}</span>
      </button>`
    )
    .join('')
  const subtitle = index.generatedAt ? `更新于 ${fmtTime(Date.parse(index.generatedAt))}` : ''
  const { close } = openSheet({ title: '内置源库', subtitle, body })
  body.querySelectorAll('[data-builtin]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const item = items[Number(btn.dataset.builtin)]
      if (!item) return
      const end = btn.querySelector('.row-end')
      btn.disabled = true
      if (end) end.textContent = '导入中…'
      try {
        const { importBuiltinSource } = await import('../sources/seeder.js')
        const list = await importBuiltinSource(base, item, ({ done, total, count }) => {
          if (end) end.textContent = `${done}/${total}（${count}）`
        })
        const result = await mergeSources(list, { overwrite: false })
        await setSettings({ seededSources: true, seededChunks: 0 })
        close()
        await paintSources(root)
        toast(importSummary(result))
      } catch (err) {
        if (end) end.textContent = '失败'
        toast(`导入失败：${err.message}`)
      } finally {
        btn.disabled = false
      }
    })
  )
}
