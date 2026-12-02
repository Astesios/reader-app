import { icon } from '../ui/icons.js'
import { esc } from '../ui/dom.js'

const TABS = [
  { path: '/shelf', label: '书架', icon: 'shelf' },
  { path: '/sources', label: '书源', icon: 'globe' },
  { path: '/history', label: '阅读', icon: 'clock' },
  { path: '/me', label: '我的', icon: 'user' }
]

export function renderTabbar(active = '/shelf') {
  return `<nav class="tabbar" role="tablist" aria-label="主导航">
    ${TABS.map(
      (t) => `<button class="tab" role="tab" data-path="${t.path}" aria-selected="${t.path === active}">
        ${icon(t.icon)}
        <span>${esc(t.label)}</span>
      </button>`
    ).join('')}
  </nav>`
}

export function bindTabbar(root, navigate) {
  root.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.path))
  })
}
