export function searchText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, '')
}

function fieldMatch(query, value, [exact, prefix, contains]) {
  if (!query || !value) return 0
  if (value === query) return exact
  const size = query.length / value.length
  if (value.startsWith(query)) return prefix + size
  if (value.includes(query)) return contains + size
  if (query.length < 2) return 0

  // 有序子序列优先，字面散匹配只用来区分最后一档。
  let next = 0
  for (const character of value) {
    if (next < query.length && query[next] === character) next++
  }
  if (next === query.length) return contains / 2 + size
  return Math.min(1, next / query.length) * 10
}

export function searchRank(query, item) {
  const title = searchText(item.name)
  const author = searchText(String(item.author || '').replace(/^\s*作者\s*[:：]\s*/, ''))
  const titleScore = fieldMatch(query, title, [1000, 800, 700])
  const authorScore = fieldMatch(query, author, [900, 600, 500])
  return { key: JSON.stringify([title, author]), title, author, score: Math.max(titleScore, authorScore) }
}

const collator = new Intl.Collator('zh-Hans-CN', { numeric: true })

export function resultPosition(ordered, rank) {
  let first = 0
  let last = ordered.length
  while (first < last) {
    const mid = Math.floor((first + last) / 2)
    const item = ordered[mid]
    const order = item.score - rank.score || collator.compare(rank.title, item.title) ||
      collator.compare(rank.author, item.author)
    if (order < 0) last = mid
    else first = mid + 1
  }
  return first
}
