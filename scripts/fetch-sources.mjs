/**
 * 构建期抓取固定书源，落到 public/sources/，与 Pages 同源分发。
 *
 * 为什么放在构建期：同源请求没有 CORS，也不需要任何代理或口令。
 * 代价：JSON 会公开在站点上，所以必须清洗授权类 Header（默认剔除）。
 *
 * 用法：node scripts/fetch-sources.mjs
 * 配置：scripts/sources.json
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

const ROOT = process.cwd()
const OUT_DIR = path.join(ROOT, 'public', 'sources')
const CONFIG = path.join(ROOT, 'scripts', 'sources.json')

const SENSITIVE_HEADERS = ['x-my-src', 'authorization', 'cookie', 'referer', 'x-api-key']

function slug(name, index) {
  // 文件名只用 ascii，中文名保存在 index.json 里，避免 URL 编码问题
  const base = String(name || 'source')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return `${base || 'source'}-${index}.json`
}

function sanitizeHeader(source) {
  const copy = { ...source }
  const header = copy.header
  if (!header) return copy
  let parsed = null
  if (typeof header === 'string') {
    try {
      parsed = JSON.parse(header)
    } catch {
      return copy
    }
  } else if (typeof header === 'object') {
    parsed = { ...header }
  }
  if (parsed) {
    for (const key of Object.keys(parsed)) {
      if (SENSITIVE_HEADERS.includes(key.toLowerCase())) delete parsed[key]
    }
    copy.header = typeof header === 'string' ? JSON.stringify(parsed) : parsed
  }
  return copy
}

function sanitizePayload(payload) {
  const list = Array.isArray(payload) ? payload : payload?.bookSources || [payload]
  return Array.isArray(payload) ? list.map(sanitizeHeader) : { bookSources: list.map(sanitizeHeader) }
}

async function main() {
  let config = { sources: [] }
  try {
    config = JSON.parse(await fs.readFile(CONFIG, 'utf8'))
  } catch {
    console.warn('[sources] 没有找到 scripts/sources.json，跳过')
    return
  }
  const list = Array.isArray(config.sources) ? config.sources : []
  await fs.mkdir(OUT_DIR, { recursive: true })

  const index = []
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (!item?.url) continue
    const name = item.name || `书源 ${i + 1}`
    try {
      const res = await fetch(item.url, {
        headers: { 'User-Agent': 'yuejian-build/1.0 (+https://github.com/Astesios/reader-app)' },
        redirect: 'follow',
        signal: AbortSignal.timeout(20000)
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      const payload = JSON.parse(text)
      const clean = sanitizePayload(payload)
      const file = slug(name, i)
      const base = file.replace(/\.json$/, '')
      const all = Array.isArray(clean) ? clean : clean.bookSources || [clean]
      // 跳过超大单源（如 1.8MB 的「起点小说」）：弱网下单个包就超时，且多为 JS 重型源
      const MAX_SOURCE_BYTES = 500 * 1024
      const list = all.filter((source) => JSON.stringify(source).length <= MAX_SOURCE_BYTES)
      const skipped = all.length - list.length
      const count = list.length
      // 按原始字节切包（每包 ≤ 400KB，gzip 后约 100–150KB）：
      // 弱网下每包十来秒可下完，且按包断点续传
      const CHUNK_BYTES = 400 * 1024
      const groups = []
      let current = []
      let currentBytes = 0
      for (const source of list) {
        const size = JSON.stringify(source).length + 1
        if (current.length && currentBytes + size > CHUNK_BYTES) {
          groups.push(current)
          current = []
          currentBytes = 0
        }
        current.push(source)
        currentBytes += size
      }
      if (current.length) groups.push(current)

      const chunks = []
      for (const group of groups) {
        const serialized = JSON.stringify(group)
        const chunkFile = `${base}-part-${chunks.length}.json.gz`
        const gz = gzipSync(Buffer.from(serialized, 'utf8'), { level: 9 })
        await fs.writeFile(path.join(OUT_DIR, chunkFile), gz)
        chunks.push({ file: chunkFile, count: group.length, gzipBytes: gz.length })
      }
      const totalGzip = chunks.reduce((n, c) => n + c.gzipBytes, 0)
      index.push({
        name,
        count,
        chunks,
        source: item.url,
        note: item.note || ''
      })
      console.log(
        `[sources] ${name} → ${chunks.length} 包 / ${count} 本（共 ${(totalGzip / 1024 / 1024).toFixed(2)}MB gzip）` +
          (skipped ? `，跳过 ${skipped} 个超大源` : '')
      )
    } catch (err) {
      console.warn(`[sources] 跳过 ${name}: ${err.message}`)
    }
  }

  await fs.writeFile(
    path.join(OUT_DIR, 'index.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), count: index.length, sources: index }, null, 2)
  )
  console.log(`[sources] 完成，共 ${index.length} 个源`)
}

main().catch((err) => {
  console.error('[sources] 失败', err)
  process.exitCode = 0 // 不阻塞构建
})
