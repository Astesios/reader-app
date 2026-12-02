import { listBooks } from '../storage/repo.js'

export const state = {
  books: [],
  filter: 'all',
  sort: 'recent',
  settings: null,
  ready: false
}

const subs = new Set()

export function subscribe(fn) {
  subs.add(fn)
  return () => subs.delete(fn)
}

export function emit() {
  for (const fn of subs) fn(state)
}

export async function loadBooks() {
  state.books = await listBooks(state.filter)
  return state.books
}

export function sortBooks(books, sort = state.sort) {
  const copy = [...books]
  if (sort === 'recent') {
    copy.sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0))
  } else if (sort === 'added') {
    copy.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
  } else if (sort === 'title') {
    copy.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh-Hans-CN'))
  }
  return copy
}

export function continueBook(books) {
  return (
    [...books]
      .filter((b) => (b.progress || 0) > 0)
      .sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0))[0] || books[0]
  )
}
