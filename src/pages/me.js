import { icon } from '../ui/icons.js'
import { esc, fmtBytes } from '../ui/dom.js'
import { toast, openSheet, confirmSheet, pickFile } from '../ui/feedback.js'
import { navigate } from '../app/router.js'
import { getSettings, setSettings } from '../storage/repo.js'
import { exportBackup, restoreBackup, clearAllData } from '../storage/backup.js'
import { db } from '../storage/db.js'

export function renderMeShell() {
  return `
    <div class="page page-enter with-tabbar">
      <header class="page-head">
        <div class="head-copy">
          <h1>我的</h1>
          <p class="head-sub">数据留在本机，读完不必联网</p>
        </div>
      </header>
      <div id="me-profile"></div>

      <section class="me-section">
        <h3>阅读偏好</h3>
        <div class="list-group" id="pref-list"></div>
      </section>

      <section class="me-section">
        <h3>数据</h3>
        <div class="list-group" id="data-list"></div>
      </section>

      <section class="me-section">
        <h3>关于</h3>
        <div class="list-group" id="about-list"></div>
      </section>
    </div>
  `
}

export async function mountMe(root) {
  const settings = await getSettings()
  const stats = await db.books.count()
  let est = { usage: 0, quota: 0 }
  try {
    est = (await navigator.storage?.estimate?.()) || est
  } catch {
    /* ignore */
  }
  const usedPct = est.quota ? Math.min(100, (est.usage / est.quota) * 100) : 0

  root.querySelector('#me-profile').innerHTML = `
    <div class="profile-card">
      <div class="profile-name">阅间 · 本机书库</div>
      <p class="profile-desc">${stats} 本书保存在这台 iPhone 上。没有账号，没有云端，读过的每一页都只属于你。</p>
      <div class="storage-bar"><i style="width:${usedPct.toFixed(1)}%"></i></div>
      <div class="storage-meta">
        <span>已用 ${fmtBytes(est.usage)}</span>
        <span>配额 ${fmtBytes(est.quota)}</span>
      </div>
    </div>
  `

  root.querySelector('#pref-list').innerHTML = `
    <button class="list-row" data-act="pref">
      ${icon('type')}
      <span class="list-main"><span class="list-title">阅读偏好</span><span class="list-desc">${themeLabel(settings.theme)} · ${settings.fontSize} pt · ${settings.pageMode === 'page' ? '左右翻页' : '上下滚动'}</span></span>
      <span class="list-end">${icon('chevronRight')}</span>
    </button>
    <button class="list-row" data-act="sources">
      ${icon('globe')}
      <span class="list-main"><span class="list-title">书源管理</span><span class="list-desc">导入、启用与分享书源</span></span>
      <span class="list-end">${icon('chevronRight')}</span>
    </button>
    <button class="list-row" data-act="proxy">
      ${icon('cloud')}
      <span class="list-main"><span class="list-title">下载代理</span><span class="list-desc">${settings.proxyUrl ? `已配置 · ${hostOf(settings.proxyUrl)}` : '未配置，链接导入直连书源'}</span></span>
      <span class="list-end">${icon('chevronRight')}</span>
    </button>
  `

  root.querySelector('#data-list').innerHTML = `
    <button class="list-row" data-act="export">
      ${icon('download')}
      <span class="list-main"><span class="list-title">导出备份</span><span class="list-desc">设置与书源 / 阅读记录 / 完整数据</span></span>
      <span class="list-end">${icon('chevronRight')}</span>
    </button>
    <button class="list-row" data-act="restore">
      ${icon('upload')}
      <span class="list-main"><span class="list-title">恢复备份</span><span class="list-desc">从 JSON 或 ZIP 恢复，写入前会校验</span></span>
      <span class="list-end">${icon('chevronRight')}</span>
    </button>
    <button class="list-row" data-act="clear" style="color:#9a5a4a">
      ${icon('trash')}
      <span class="list-main"><span class="list-title">清空本机数据</span><span class="list-desc">删除书籍、章节、进度与书源</span></span>
      <span class="list-end">${icon('chevronRight')}</span>
    </button>
  `

  const controlled = await isControlled()
  root.querySelector('#about-list').innerHTML = `
    <div class="list-row">
      ${icon('info')}
      <span class="list-main"><span class="list-title">阅间 Reader</span><span class="list-desc">V0.1.0 · PWA · 本地优先</span></span>
      <span class="list-end">离线可用</span>
    </div>
    <div class="list-row">
      ${icon('cloud')}
      <span class="list-main"><span class="list-title">离线状态</span><span class="list-desc">${controlled ? '应用外壳已缓存，可断网启动' : '尚未接管缓存，联网后自动完成'}</span></span>
      <span class="list-end">${controlled ? '已就绪' : '准备中'}</span>
    </div>
    <button class="list-row" data-act="update">
      ${icon('refresh')}
      <span class="list-main"><span class="list-title">检查更新</span><span class="list-desc">新版本安装完成后再提示更新</span></span>
      <span class="list-end">${icon('chevronRight')}</span>
    </button>
  `

  root.querySelector('[data-act="pref"]').addEventListener('click', () => openPreferenceSheet(root))
  root.querySelector('[data-act="sources"]').addEventListener('click', () => navigate('/sources'))
  root.querySelector('[data-act="proxy"]').addEventListener('click', () => openProxySheet(root))
  root.querySelector('[data-act="export"]').addEventListener('click', () => openExportSheet(root))
  root.querySelector('[data-act="restore"]').addEventListener('click', () => restoreFlow(root))
  root.querySelector('[data-act="clear"]').addEventListener('click', () => clearFlow(root))
  root.querySelector('[data-act="update"]').addEventListener('click', async () => {
    const reg = window.__YUEJIAN_SW__
    if (!reg) return toast('当前不是安装模式，刷新页面即可获取最新版本')
    try {
      await reg.update()
      toast('已检查更新；有新版本会提示你')
    } catch {
      toast('检查更新失败，请稍后再试')
    }
  })
}

function themeLabel(theme) {
  return { paper: '纸质', sepia: '米黄', night: '夜间' }[theme] || '纸质'
}

async function isControlled() {
  try {
    return Boolean(navigator.serviceWorker?.controller)
  } catch {
    return false
  }
}

function openPreferenceSheet(root) {
  const body = document.createElement('div')
  body.innerHTML = `
    <div class="setting-block"><div class="setting-label">字号</div>
      <div class="font-stepper">
        <button data-act="fs-down">A−</button><span class="fs-value"><span id="pref-fs">18</span> pt</span><button data-act="fs-up">A+</button>
      </div>
    </div>
    <div class="setting-block"><div class="setting-label">主题</div>
      <div class="theme-row">
        ${['paper', 'sepia', 'night']
          .map((t) => `<button class="theme-dot" data-theme="${t}">${themeLabel(t)}</button>`)
          .join('')}
      </div>
    </div>
    <div class="setting-block"><div class="setting-label">翻页</div>
      <div class="seg">
        <button data-mode="page">左右翻页</button>
        <button data-mode="scroll">上下滚动</button>
      </div>
    </div>
  `
  const { close } = openSheet({ title: '阅读偏好', body })
  getSettings().then((s) => {
    body.querySelector('#pref-fs').textContent = s.fontSize
    body.querySelectorAll('[data-theme]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === s.theme)))
    body.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === s.pageMode)))
  })

  const commit = async (patch) => {
    await setSettings(patch)
    toast('已保存，在阅读页生效')
    await mountMe(root)
  }
  body.querySelector('[data-act="fs-down"]').addEventListener('click', async () => {
    const s = await getSettings()
    const v = Math.max(13, s.fontSize - 1)
    body.querySelector('#pref-fs').textContent = v
    commit({ fontSize: v })
  })
  body.querySelector('[data-act="fs-up"]').addEventListener('click', async () => {
    const s = await getSettings()
    const v = Math.min(26, s.fontSize + 1)
    body.querySelector('#pref-fs').textContent = v
    commit({ fontSize: v })
  })
  body.querySelectorAll('[data-theme]').forEach((b) =>
    b.addEventListener('click', () => {
      body.querySelectorAll('[data-theme]').forEach((x) => x.setAttribute('aria-pressed', 'false'))
      b.setAttribute('aria-pressed', 'true')
      commit({ theme: b.dataset.theme })
    })
  )
  body.querySelectorAll('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      body.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', 'false'))
      b.setAttribute('aria-pressed', 'true')
      commit({ pageMode: b.dataset.mode })
    })
  )
}

function openExportSheet(root) {
  const body = document.createElement('div')
  body.innerHTML = `
    <button class="sheet-row" data-scope="meta"><span class="row-icon">${icon('file')}</span>
      <span class="row-main"><span class="row-title">设置与书源</span><span class="row-desc">体积最小，换设备时先恢复书源</span></span></button>
    <button class="sheet-row" data-scope="reading"><span class="row-icon">${icon('bookmark')}</span>
      <span class="row-main"><span class="row-title">阅读记录</span><span class="row-desc">书籍信息、进度、历史与书签</span></span></button>
    <button class="sheet-row" data-scope="full"><span class="row-icon">${icon('download')}</span>
      <span class="row-main"><span class="row-title">完整数据（ZIP）</span><span class="row-desc">包含导入的原始书籍文件，可能较大</span></span></button>
  `
  const { close } = openSheet({ title: '导出备份', subtitle: '备份会保存为文件，可存到 iCloud 或隔空投送', body })
  body.querySelectorAll('[data-scope]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const scope = btn.dataset.scope
      close()
      toast('正在打包…')
      try {
        const { blob, filename } = await exportBackup(scope)
        const { saveBlob } = await import('../storage/backup.js')
        await saveBlob(blob, filename)
        toast('备份已生成')
      } catch (err) {
        toast(`导出失败：${err.message}`)
      }
    })
  )
}

async function restoreFlow(root) {
  const files = await pickFile({ accept: '.json,.zip,application/json,application/zip' })
  if (!files.length) return
  const ok = await confirmSheet({
    title: '恢复备份',
    message: '恢复会覆盖当前本机的书籍、进度与书源。建议先导出一份当前数据。',
    confirmText: '继续恢复'
  })
  if (!ok) return
  try {
    const result = await restoreBackup(files[0])
    toast(`已恢复 ${result.books} 本书、${result.sources} 个书源`)
    await mountMe(root)
  } catch (err) {
    toast(`恢复失败：${err.message}`)
  }
}

async function clearFlow(root) {
  const ok = await confirmSheet({
    title: '清空本机数据',
    message: '书籍、章节、进度、书签与书源都会被删除，且无法恢复。设置会保留。',
    confirmText: '清空',
    danger: true
  })
  if (!ok) return
  await clearAllData({ keepSettings: true })
  toast('已清空本机数据')
  await mountMe(root)
}


function hostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function openProxySheet(root) {
  const wrap = document.createElement('div')
  wrap.innerHTML = `
    <p class="proxy-intro">用于书源下载和在线阅读。普通 HTTPS 请求优先直连，跨域 POST 和 HTTP 书源使用代理。地址与口令保存在本机。</p>
    <label class="proxy-label">代理地址</label>
    <input class="field" id="proxy-url" placeholder="https://your-worker.workers.dev" autocapitalize="off" autocorrect="off" spellcheck="false" />
    <label class="proxy-label">访问口令</label>
    <input class="field" id="proxy-key" type="password" placeholder="Worker 的 ACCESS_KEY" autocomplete="off" />
    <div class="proxy-actions">
      <button class="primary-btn" id="proxy-save">保存</button>
      <button class="scan-action" id="proxy-clear" style="flex:0 0 auto;padding:0 18px">清除</button>
    </div>
  `
  const { close } = openSheet({ title: '下载代理', body: wrap })
  getSettings().then((s) => {
    wrap.querySelector('#proxy-url').value = s.proxyUrl || ''
    wrap.querySelector('#proxy-key').value = s.proxyKey || ''
  })
  wrap.querySelector('#proxy-save').addEventListener('click', async () => {
    const proxyUrl = wrap.querySelector('#proxy-url').value.trim()
    const proxyKey = wrap.querySelector('#proxy-key').value.trim()
    if (proxyUrl && !/^https:\/\//i.test(proxyUrl)) return toast('代理地址需以 https:// 开头')
    await setSettings({ proxyUrl, proxyKey })
    close()
    toast(proxyUrl ? '已保存下载代理' : '已关闭下载代理')
    await mountMe(root)
  })
  wrap.querySelector('#proxy-clear').addEventListener('click', async () => {
    await setSettings({ proxyUrl: '', proxyKey: '' })
    close()
    toast('已清除下载代理')
    await mountMe(root)
  })
}
