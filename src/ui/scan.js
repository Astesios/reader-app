import jsQR from 'jsqr'
import { icon } from './icons.js'

/**
 * 调用相机扫码，返回二维码文本；用户取消或环境不支持时返回 null。
 * iOS 必须由用户手势触发，且需要 HTTPS。
 *
 * 取景界面遵循 Apple 的「暗角聚焦 + 四角标记 + 匀速扫描线」：
 * 只动 transform/opacity；关闭按钮按压即时反馈。
 */
export async function scanQrCode({ container, signal } = {}) {
  if (signal?.aborted) return null
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前浏览器不支持相机扫码，可改用相册图片识别')
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment' },
    audio: false
  })
  if (signal?.aborted) {
    stream.getTracks().forEach((track) => track.stop())
    return null
  }
  const wrapper = container || document.createElement('div')
  wrapper.innerHTML = `
    <div class="scanner" data-scanning="true">
      <video class="scanner-video" playsinline muted autoplay></video>
      <div class="scanner-shade"></div>
      <div class="scanner-frame" aria-hidden="true">
        <i class="c1"></i><i class="c2"></i><i class="c3"></i><i class="c4"></i>
        <span class="scanner-sweep"></span>
      </div>
      <button class="scanner-close" type="button" data-act="cancel" aria-label="关闭扫码">
        ${icon('x')}
      </button>
    </div>
  `
  const video = wrapper.querySelector('.scanner-video')
  video.muted = true
  video.srcObject = stream

  return new Promise((resolve, reject) => {
    let stopped = false
    let frame = 0
    let lastFrame = -Infinity
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    const button = wrapper.querySelector('[data-act="cancel"]')

    const finish = (value, error) => {
      if (stopped) return
      stopped = true
      cancelAnimationFrame(frame)
      stream.getTracks().forEach((track) => track.stop())
      video.srcObject = null
      wrapper.querySelector('.scanner')?.setAttribute('data-scanning', 'false')
      button.removeEventListener('click', cancel)
      window.removeEventListener('pagehide', cancel)
      signal?.removeEventListener('abort', cancel)
      if (error) reject(error)
      else resolve(value)
    }
    const cancel = () => finish(null)

    const tick = (time) => {
      if (stopped) return
      try {
        if (time - lastFrame >= 95 && video.readyState >= 2 && video.videoWidth && video.videoHeight) {
          lastFrame = time
          const text = decodeFrame(video, canvas, context, video.videoWidth, video.videoHeight, 960)
          if (text) return finish(text)
        }
        frame = requestAnimationFrame(tick)
      } catch (error) {
        finish(null, error)
      }
    }

    button.addEventListener('click', cancel)
    window.addEventListener('pagehide', cancel)
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) return cancel()
    frame = requestAnimationFrame(tick)
    video.play().catch((error) => finish(null, error))
  })
}

function decodeFrame(image, canvas, context, width, height, limit) {
  if (!context) throw new Error('当前浏览器无法读取二维码图像')
  const scale = Math.min(1, limit / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  context.drawImage(image, 0, 0, w, h)
  const { data } = context.getImageData(0, 0, w, h)
  return jsQR(data, w, h, { inversionAttempts: 'attemptBoth' })?.data || null
}

/** 从图片文件识别二维码，兼容没有 createImageBitmap 的 Safari。 */
export async function decodeQrFromImage(file) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })
  let bitmap
  try {
    bitmap = await globalThis.createImageBitmap?.(file)
  } catch {
    // 由 HTMLImageElement 尝试浏览器自己的图像解码路径。
  }
  if (bitmap) {
    try {
      return decodeFrame(bitmap, canvas, context, bitmap.width, bitmap.height, 2000)
    } finally {
      bitmap.close()
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = () => reject(new Error('无法读取选中的图片'))
      image.src = url
    })
    return decodeFrame(image, canvas, context, image.naturalWidth, image.naturalHeight, 2000)
  } finally {
    URL.revokeObjectURL(url)
  }
}
