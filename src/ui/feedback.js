import { $, esc } from './dom.js'

let wrap

export function toast(message, duration = 2200) {
  if (!wrap) {
    wrap = document.createElement('div')
    wrap.className = 'toast-wrap'
    document.body.appendChild(wrap)
  }
  const node = document.createElement('div')
  node.className = 'toast'
  node.textContent = message
  wrap.appendChild(node)
  setTimeout(() => {
    node.style.opacity = '0'
    node.style.transition = 'opacity .2s ease'
    setTimeout(() => node.remove(), 220)
  }, duration)
  return node
}

/**
 * 底部弹层。
 * @param {{title:string, subtitle?:string, body:string|HTMLElement, onClose?:()=>void, onMount?:(root:HTMLElement, close:()=>void)=>void, dismissible?:boolean}} opts
 */
export function openSheet(opts) {
  const { title, subtitle = '', body = '', onMount, onClose, dismissible = true } = opts
  const backdrop = document.createElement('div')
  backdrop.className = 'backdrop'
  backdrop.dataset.open = 'false'

  const sheet = document.createElement('div')
  sheet.className = 'sheet'
  sheet.dataset.open = 'false'
  sheet.innerHTML = `
    <div class="sheet-handle"></div>
    <h3>${esc(title)}</h3>
    ${subtitle ? `<p class="sheet-sub">${esc(subtitle)}</p>` : ''}
    <div class="sheet-body">${typeof body === 'string' ? body : ''}</div>
  `
  if (body instanceof HTMLElement) sheet.querySelector('.sheet-body').appendChild(body)

  document.body.append(backdrop, sheet)
  document.documentElement.style.overflow = 'hidden'

  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    onClose?.()
    backdrop.dataset.open = 'false'
    sheet.dataset.open = 'false'
    document.documentElement.style.overflow = ''
    setTimeout(() => {
      backdrop.remove()
      sheet.remove()
    }, 320)
    document.removeEventListener('keydown', onKey)
  }
  const onKey = (e) => {
    if (e.key === 'Escape') close()
  }
  document.addEventListener('keydown', onKey)
  backdrop.addEventListener('click', () => dismissible && close())

  requestAnimationFrame(() => {
    if (closed) return
    backdrop.dataset.open = 'true'
    sheet.dataset.open = 'true'
  })

  if (onMount) onMount(sheet, close)
  return { close, sheet, backdrop }
}

export function confirmSheet({ title, message, confirmText = '确定', danger = false }) {
  return new Promise((resolve) => {
    const body = document.createElement('div')
    body.innerHTML = `
      <p style="font-size:14px;line-height:1.7;color:var(--ink-3);padding:2px 0 18px">${esc(message)}</p>
      <div style="display:flex;gap:10px">
        <button class="pill" data-act="cancel" style="flex:1;height:46px;background:var(--surface)">取消</button>
        <button class="pill" data-act="ok" style="flex:1;height:46px;${danger ? 'background:#f3e6e2;color:#8d4a3c' : 'background:var(--green);color:#f7f5ef'}">${esc(confirmText)}</button>
      </div>
    `
    const { close } = openSheet({ title, body })
    body.querySelector('[data-act="cancel"]').addEventListener('click', () => {
      close()
      resolve(false)
    })
    body.querySelector('[data-act="ok"]').addEventListener('click', () => {
      close()
      resolve(true)
    })
  })
}

export function pickFile({ accept = '*/*', multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.style.display = 'none'
    document.body.appendChild(input)
    input.addEventListener('change', () => {
      const files = [...(input.files || [])]
      input.remove()
      resolve(files)
    })
    input.addEventListener('cancel', () => {
      input.remove()
      resolve([])
    })
    input.click()
  })
}
