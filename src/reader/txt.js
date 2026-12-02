/** TXT 分章（与 Legado 的章节正则对齐） */
export const CHAPTER_RE =
  /^\s*(?:第[一二三四五六七八九十百千万零〇两\d]{1,12}[章节回卷部篇集幕]|Chapter\s+\d+|CHAPTER\s+\d+)[^\n]{0,40}$/gm

export function splitChapters(text) {
  const clean = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .trim()
  if (!clean) return []
  const marks = []
  CHAPTER_RE.lastIndex = 0
  let m
  while ((m = CHAPTER_RE.exec(clean))) {
    marks.push({ index: m.index, title: m[0].trim() })
  }
  if (marks.length === 0) {
    return [{ title: '正文', content: clean }]
  }
  const chapters = []
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].index
    const end = i + 1 < marks.length ? marks[i + 1].index : clean.length
    const body = clean.slice(start, end)
    const firstLineEnd = body.indexOf('\n')
    chapters.push({
      title: marks[i].title,
      content: body.slice(firstLineEnd > 0 ? firstLineEnd : 0).trim() || marks[i].title
    })
  }
  if (marks[0].index > 20) {
    const preface = clean.slice(0, marks[0].index).trim()
    if (preface) chapters.unshift({ title: '序', content: preface })
  }
  return chapters
}
