import jsQR from 'jsqr'

/**
 * 调用相机扫码，返回二维码文本；用户取消或环境不支持时返回 null。
 * iOS 必须由用户手势触发，且需要 HTTPS。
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
    <div class="scan-stage">
      <video playsinline muted autoplay></video>
      <div class="scan-frame"></div>
      <p class="scan-tip">把书源二维码放进框内</p>
      <button class="pill" data-act="cancel" style="margin-top:14px">取消</button>
    </div>
  `
  const video = wrapper.querySelector('video')
  video.srcObject = stream

  return new Promise((resolve, reject) => {
    let stopped = false
    let raf = 0
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })

    const stop = () => {
      stopped = true
      cancelAnimationFrame(raf)
      stream.getTracks().forEach((t) => t.stop())
      video.srcObject = null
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
