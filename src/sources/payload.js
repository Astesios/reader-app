/**
 * 拉取内置源库文件：支持 .json 与 .json.gz。
 *
 * 合集压缩后约 1MB（原始 8.4MB），弱网下也能在几秒内完成。
 * DecompressionStream 需要 Safari 16.4+ / iOS 16.4+，本项目目标 iOS 17+。
 */
export async function fetchSourcePayload(url, { timeout = 120000 } = {}) {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeout) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)

  const buf = new Uint8Array(await res.arrayBuffer())
  // 有些静态服务器会对 .gz 设置 Content-Encoding，fetch 已自动解压；
  // 用 magic bytes 判断，两种服务器行为都兼容
  const isGzip = buf[0] === 0x1f && buf[1] === 0x8b
  if (!isGzip) return new TextDecoder().decode(buf)

  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前系统不支持 gzip 解压，请升级到 iOS 16.4 以上')
  }
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}
