import * as THREE from 'three'

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Warm ivory wall with a soft falloff toward the floor. */
export function createWallTexture() {
  const canvas = makeCanvas(8, 512)
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, 0, 512)
  gradient.addColorStop(0, '#fffbf5')
  gradient.addColorStop(0.3, '#fdf6ec')
  gradient.addColorStop(0.68, '#f9efe1')
  gradient.addColorStop(1, '#ecdcc5')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 8, 512)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  return texture
}

/** Procedural honey-oak grain for the picture frames. */
export function createWoodTexture() {
  const canvas = makeCanvas(512, 512)
  const ctx = canvas.getContext('2d')
  const rand = mulberry32(20260412)

  const base = ctx.createLinearGradient(0, 0, 512, 0)
  base.addColorStop(0, '#c29158')
  base.addColorStop(0.42, '#d2a46b')
  base.addColorStop(0.72, '#c9995f')
  base.addColorStop(1, '#bd8a51')
  ctx.fillStyle = base
  ctx.fillRect(0, 0, 512, 512)

  for (let i = 0; i < 170; i += 1) {
    const x0 = rand() * 512
    const amp = 1.2 + rand() * 6.5
    const freq = 0.0035 + rand() * 0.0105
    const phase = rand() * Math.PI * 2
    const drift = (rand() - 0.5) * 34
    ctx.beginPath()
    for (let y = -12; y <= 524; y += 8) {
      const x =
        x0 +
        drift * (y / 512) +
        Math.sin(y * freq * Math.PI * 2 + phase) * amp +
        Math.sin(y * 0.05 + phase * 1.7) * amp * 0.35
      if (y === -12) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    const light = rand() > 0.42
    ctx.strokeStyle = light
      ? `rgba(255, 230, 188, ${0.035 + rand() * 0.1})`
      : `rgba(104, 64, 26, ${0.03 + rand() * 0.11})`
    ctx.lineWidth = 0.5 + rand() * 2.1
    ctx.stroke()
  }

  const sheen = ctx.createLinearGradient(0, 0, 512, 512)
  sheen.addColorStop(0, 'rgba(255, 240, 214, 0.12)')
  sheen.addColorStop(0.5, 'rgba(255, 240, 214, 0)')
  sheen.addColorStop(1, 'rgba(86, 52, 18, 0.09)')
  ctx.fillStyle = sheen
  ctx.fillRect(0, 0, 512, 512)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(2.4, 2.4)
  return texture
}

/** Soft contact shadow that sits behind each frame. */
export function createShadowTexture() {
  const canvas = makeCanvas(256, 256)
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, 256, 256)
  ctx.shadowColor = 'rgba(86, 58, 26, 0.62)'
  ctx.shadowBlur = 30
  ctx.shadowOffsetX = 3
  ctx.shadowOffsetY = 6
  ctx.fillStyle = 'rgba(86, 58, 26, 0.5)'
  ctx.beginPath()
  ctx.roundRect(68, 66, 120, 124, 6)
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.fill()

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function drawTrackedText(ctx, text, x, y, tracking) {
  let cursor = x
  for (const char of text) {
    ctx.fillText(char, cursor, y)
    cursor += ctx.measureText(char).width + tracking
  }
  return cursor - tracking
}

function measureTrackedText(ctx, text, tracking) {
  let width = 0
  for (const char of text) width += ctx.measureText(char).width + tracking
  return Math.max(0, width - tracking)
}

/** Printed wall label: title, date and place. */
export function createCaptionTexture(artwork) {
  const W = 1024
  const H = 256
  const canvas = makeCanvas(W, H)
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, W, H)

  // short rule above the title
  ctx.fillStyle = 'rgba(126, 101, 73, 0.55)'
  ctx.fillRect(10, 42, 36, 3)

  // title — serif
  let titleSize = 68
  const title = artwork.title || 'Untitled'
  do {
    ctx.font = `600 ${titleSize}px "Cormorant Garamond", "Iowan Old Style", Georgia, serif`
    if (ctx.measureText(title).width <= W - 22) break
    titleSize -= 2
  } while (titleSize > 38)
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#42362a'
  ctx.fillText(title, 9, 130)

  // meta — tracked uppercase sans
  const meta = [artwork.date, artwork.location].filter(Boolean).join('  ·  ').toUpperCase()
  let metaSize = 24
  let tracking = 3.4
  do {
    ctx.font = `600 ${metaSize}px Manrope, "Helvetica Neue", Arial, sans-serif`
    if (measureTrackedText(ctx, meta, tracking) <= W - 22) break
    metaSize -= 1
    tracking = Math.max(1.6, tracking - 0.12)
  } while (metaSize > 15)
  ctx.fillStyle = 'rgba(104, 85, 64, 0.9)'
  drawTrackedText(ctx, meta, 10, 198, tracking)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  return texture
}

/** Shown only if a photograph fails to decode. */
export function createFallbackTexture(artwork) {
  const canvas = makeCanvas(640, 800)
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, 0, 800)
  gradient.addColorStop(0, '#ecdcc5')
  gradient.addColorStop(1, '#cdb28c')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 640, 800)
  ctx.fillStyle = 'rgba(85, 62, 38, 0.72)'
  ctx.font = '600 52px "Cormorant Garamond", Georgia, serif'
  ctx.textAlign = 'center'
  const initial = (artwork.title || 'M').trim().charAt(0).toUpperCase()
  ctx.fillText(initial, 320, 420)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
