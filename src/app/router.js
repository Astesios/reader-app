const listeners = new Set()
let current = '/shelf'

export function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/shelf'
  const [path, qs] = raw.split('?')
  const params = Object.fromEntries(new URLSearchParams(qs || ''))
  return { path: path || '/shelf', params }
}

export function currentPath() {
  return parseHash().path
}

export function navigate(to, { replace = false } = {}) {
  const target = to.startsWith('#') ? to.slice(1) : to
  if (replace) {
    history.replaceState(null, '', `#${target}`)
    current = target
    emit()
  } else {
    location.hash = target
  }
}

export function onRoute(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function emit() {
  const { path, params } = parseHash()
  current = path
  for (const fn of listeners) fn(path, params)
}

export function startRouter(render) {
  if (render) listeners.add(render)
  window.addEventListener('hashchange', emit)
  emit()
}

export function route(path) {
  return current === path
}
