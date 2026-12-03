import jsQR from 'jsqr'
import { icon } from './icons.js'

/**
 * 调用相机扫码，返回二维码文本；用户取消或环境不支持时返回 null。
 * iOS 必须由用户手势触发，且需要 HTTPS。
 *
 * 取景界面遵循 Apple 的「暗角聚焦 + 四角标记 + 匀速扫描线」：
 * 只动 transform/opacity；关闭按钮按压即时反馈。
 */
export async function scanQrCode({ container } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前浏览器不支持相机扫码，可改用相册图片识别')
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment' },
    audio: false
  })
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
  video.srcObject = stream

  return new Promise((resolve) => {
    let stopped = false
    let raf = 0
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })

    const stop = () => {
      stopped = true
      cancelAnimationFrame(raf)
      stream.getTracks().forEach((t) => t.stop())
      video.srcObject = null
      wrapper.querySelector('.scanner')?.setAttribute('data-scanning', 'false')
    }
    wrapper.querySelector('[data-act="cancel"]').addEventListener('click', () => {
      stop()
      resolve(null)
    })

    const tick = () => {
      if (stopped) return
      if (video.readyState >= 2) {
        const w = video.videoWidth
        const h = video.videoHeight
        if (w && h) {
          canvas.width = w
          canvas.height = h
          ctx.drawImage(video, 0, 0, w, h)
          const data = ctx.getImageData(0, 0, w, h)
          const code = jsQR(data.data, w, h, { inversionAttempts: 'dontInvert' })
          if (code?.data) {
            stop()
            resolve(code.data)
            return
          }
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    // 页面被关闭或跳转时释放摄像头
    window.addEventListener(
      'pagehide',
      () => {
        if (!stopped) stop()
      },
      { once: true }
    )
  })
}

/** 从图片文件识别二维码 */
export async function decodeQrFromImage(file) {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(bitmap, 0, 0)
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const code = jsQR(data.data, canvas.width, canvas.height)
  return code?.data || null
}
