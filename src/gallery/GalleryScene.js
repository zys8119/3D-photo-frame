import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import {
  createWoodTexture,
  createWallTexture,
  createShadowTexture,
  createCaptionTexture,
  createFallbackTexture,
} from './textures.js'

const UP = new THREE.Vector3(0, 1, 0)
const HALF_WIDTH = 2.62
const WALL_HEIGHT = 4.5
const EYE_HEIGHT = 1.62
const FRAME_BORDER = 0.045
const FRAME_BOTTOM = 1.03
const ART_MIN_S = 3.85
const BAY_STEP = 4.2

// The hall is a gently winding corridor that repeats itself every period,
// so the visitor can keep walking forever in either direction.
const CURVE_Z_PERIOD = 36
const CURVE_X_AMP = 2.4
const LOOKUP_STEPS = 2400
const LAP_COPIES = [-2, -1, 0, 1, 2]
const ARCH_LAP_BEHIND = 2
const ARCH_LAP_AHEAD = 3
const TOUR_SPEED = 0.3

const clamp = THREE.MathUtils.clamp
const damp = (current, target, lambda, dt) => current + (target - current) * (1 - Math.exp(-lambda * dt))

export default class GalleryScene {
  constructor({ container, artworks, reducedMotion = false, callbacks = {} }) {
    this.container = container
    this.initialArtworks = artworks
    this.reducedMotion = reducedMotion
    this.callbacks = callbacks

    this.runtimes = new Map()
    this.copyRuntimes = []
    this.artworkAssets = []
    this.lights = []
    this.hitMeshes = []
    this.archGeos = []
    this.archMats = []
    this.frameGeos = []
    this.frameMats = []

    this.mode = 'rail'
    this.autoTour = false
    this.tourSpeed = 1
    this.focusTarget = null
    this.focusView = null
    this.lastRailLap = 0
    this.rail = { s: 0, sTarget: 0, yaw: 0, yawTarget: 0, pitch: 0, pitchTarget: 0 }
    this.curPos = null
    this.curLook = null

    this.pointer = {
      down: false,
      moved: false,
      id: null,
      startX: 0,
      startY: 0,
      startYaw: 0,
      startPitch: 0,
    }
    this.hoverId = null

    this.ndc = new THREE.Vector2()
    this.raycaster = new THREE.Raycaster()
    this.clockTime = 0
    this.lastTime = 0
    this.lastNavKey = ''
    this.ready = false
    this.disposed = false
    this.raf = 0

    this._onPointerDown = this._onPointerDown.bind(this)
    this._onPointerMove = this._onPointerMove.bind(this)
    this._onPointerUp = this._onPointerUp.bind(this)
    this._onPointerLeave = this._onPointerLeave.bind(this)
    this._onWheel = this._onWheel.bind(this)
    this._onWindowBlur = this._onWindowBlur.bind(this)
    this._onContextLost = this._onContextLost.bind(this)
    this._frame = this._frame.bind(this)
  }

  /* ------------------------------------------------------------------ */
  /* Lifecycle                                                           */
  /* ------------------------------------------------------------------ */

  async init() {
    this._buildCurve()
    this._setupRenderer()
    this._setupScene()
    this._buildArchitecture()
    this._setupLights()
    this._setupPost()
    this._bindEvents()
    this._resize()

    this.rail.s = this.sMin
    this.rail.sTarget = this.sMin
    this.lastRailLap = Math.floor(this.rail.s / this.pathLength)
    const start = this._railDesired()
    this.curPos = start.pos.clone()
    this.curLook = start.look.clone()
    this.camera.position.copy(this.curPos)
    this.camera.lookAt(this.curLook)
    this._emitNavigate(true)

    this.lastTime = performance.now()
    this.raf = requestAnimationFrame(this._frame)

    await this._loadInitialArtworks()
    if (this.disposed) return

    this.composer.render()
    this._emitNavigate(true)
    this.ready = true
    this.callbacks.onReady?.()
  }

  async _loadInitialArtworks() {
    const list = [...this.initialArtworks]
    const total = list.length || 1
    let loaded = 0
    this.callbacks.onProgress?.(0)

    await Promise.all(
      list.map(async (artwork) => {
        const { texture, video } = await this._loadTexture(artwork)
        if (this.disposed) {
          texture.dispose()
          this._stopVideo(video)
          return
        }
        this._addArtworkBatch(artwork, texture, video)
        loaded += 1
        this.callbacks.onProgress?.(loaded / total)
      }),
    )
  }

  /** Add a visitor upload to the first comfortable free stretch of wall. */
  async addArtwork(artwork) {
    if (this.disposed) return null
    const slot = this._findSlot(artwork)
    if (!slot) return null

    artwork.side = slot.side
    artwork.s = slot.s

    const { texture, video } = await this._loadTexture(artwork)
    if (this.disposed) {
      texture.dispose()
      this._stopVideo(video)
      return null
    }
    this._addArtworkBatch(artwork, texture, video)
    return artwork
  }

  /** Share one texture/material set across a batch of repeated instances. */
  _addArtworkBatch(artwork, texture, video) {
    const assets = this._buildArtworkAssets(artwork, texture, video)
    this.artworkAssets.push(assets)
    const copies = []
    for (const lap of LAP_COPIES) {
      const runtime = this._buildArtworkInstance(artwork, assets, lap)
      this.scene.add(runtime.group)
      this.copyRuntimes.push(runtime)
      copies.push(runtime)
    }
    const primary = copies.find((copy) => copy.lap === 0) || copies[0]
    this.runtimes.set(artwork.id, primary)
    return primary
  }

  getVideoElement(id) {
    return this.runtimes.get(id)?.video || null
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.raf)

    this._resizeObserver?.disconnect()
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this._onPointerDown)
      this.canvas.removeEventListener('pointermove', this._onPointerMove)
      this.canvas.removeEventListener('pointerup', this._onPointerUp)
      this.canvas.removeEventListener('pointercancel', this._onPointerUp)
      this.canvas.removeEventListener('pointerleave', this._onPointerLeave)
      this.canvas.removeEventListener('wheel', this._onWheel)
      this.canvas.removeEventListener('webglcontextlost', this._onContextLost)
    }
    window.removeEventListener('blur', this._onWindowBlur)

    for (const runtime of this.copyRuntimes) {
      this.scene.remove(runtime.group)
      const hitIndex = this.hitMeshes.indexOf(runtime.hitMesh)
      if (hitIndex >= 0) this.hitMeshes.splice(hitIndex, 1)
    }
    this.copyRuntimes.length = 0
    for (const assets of this.artworkAssets) {
      assets.geos.forEach((geometry) => geometry.dispose())
      assets.imageMat.dispose()
      assets.capMat.dispose()
      assets.texture.dispose()
      assets.captionTexture.dispose()
      this._stopVideo(assets.video)
    }
    this.artworkAssets.length = 0
    this.runtimes.clear()
    this.hitMeshes.length = 0

    for (const light of this.lights) this.scene.remove(light)
    this.lights.length = 0

    this.archGeos.forEach((geometry) => geometry.dispose())
    this.archMats.forEach((material) => material.dispose())
    this.frameGeos.forEach((geometry) => geometry.dispose())
    this.frameMats.forEach((material) => material.dispose())

    this.wallTexture?.dispose()
    this.woodTexture?.dispose()
    this.shadowTexture?.dispose()
    this.envRenderTarget?.dispose()

    this.composer?.passes?.forEach((pass) => pass.dispose?.())
    this.composer?.dispose?.()
    this.renderer?.dispose()
    this.renderer?.forceContextLoss?.()
    if (this.canvas?.parentNode === this.container) this.container.removeChild(this.canvas)
  }

  setReducedMotion(value) {
    this.reducedMotion = Boolean(value)
  }

  setAutoTour(value) {
    this.autoTour = Boolean(value)
  }

  setTourSpeed(value) {
    const speed = Number(value)
    this.tourSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1
  }

  /* ------------------------------------------------------------------ */
  /* Scene construction                                                  */
  /* ------------------------------------------------------------------ */

  _buildCurve() {
    const table = new Float64Array(LOOKUP_STEPS + 1)
    const dz = CURVE_Z_PERIOD / LOOKUP_STEPS
    const w = (Math.PI * 2) / CURVE_Z_PERIOD
    let acc = 0
    let prevSpeed = 1
    for (let i = 1; i <= LOOKUP_STEPS; i += 1) {
      const zMid = (i - 0.5) * dz
      const slope = CURVE_X_AMP * w * Math.cos(w * zMid)
      const speed = Math.sqrt(1 + slope * slope)
      acc += ((prevSpeed + speed) / 2) * dz
      table[i] = acc
      prevSpeed = speed
    }
    this.arcTable = table
    this.pathLength = acc
    this.sMin = 1.0
    this.bays = this._buildBays()
  }

  _localAt(sLocal) {
    const table = this.arcTable
    const target = clamp(sLocal, 0, this.pathLength)
    let lo = 0
    let hi = LOOKUP_STEPS
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (table[mid] <= target) lo = mid
      else hi = mid
    }
    const segment = table[hi] - table[lo]
    const t = segment > 0 ? (target - table[lo]) / segment : 0
    const z = ((lo + t) / LOOKUP_STEPS) * CURVE_Z_PERIOD
    const w = (Math.PI * 2) / CURVE_Z_PERIOD
    const x = CURVE_X_AMP * Math.sin(w * z)
    const slope = CURVE_X_AMP * w * Math.cos(w * z)
    const norm = Math.hypot(slope, 1)
    return { x, z, tx: slope / norm, tz: 1 / norm }
  }

  _wrapS(s) {
    const L = this.pathLength
    return ((s % L) + L) % L
  }

  _sampleLocal(local, arc) {
    const { x, z, tx, tz } = this._localAt(local)
    const pos = new THREE.Vector3(x, 0, z)
    const tangent = new THREE.Vector3(tx, 0, tz).normalize()
    const right = new THREE.Vector3().crossVectors(tangent, UP).normalize()
    return {
      pos,
      tangent,
      right,
      arc,
      left: pos.clone().addScaledVector(right, -HALF_WIDTH),
      rightEdge: pos.clone().addScaledVector(right, HALF_WIDTH),
    }
  }

  /** Sample inside the repeating base period (used for the visitor's view). */
  _sampleAt(s) {
    const local = this._wrapS(s)
    return this._sampleLocal(local, local)
  }

  /** Sample without wrapping, extending the hall across repeated batches. */
  _sampleWorld(s) {
    const L = this.pathLength
    const lap = Math.floor(s / L)
    const local = s - lap * L
    const sample = this._sampleLocal(local, s)
    const offsetZ = lap * CURVE_Z_PERIOD
    sample.pos.z += offsetZ
    sample.left.z += offsetZ
    sample.rightEdge.z += offsetZ
    return sample
  }

  /** One curated stop per facing pair of works, repeated every period. */
  _buildBays() {
    const left = this.initialArtworks
      .filter((artwork) => artwork.side === 'left')
      .map((artwork) => artwork.s)
      .sort((a, b) => a - b)
    const right = this.initialArtworks
      .filter((artwork) => artwork.side === 'right')
      .map((artwork) => artwork.s)
      .sort((a, b) => a - b)
    const bays = [this.sMin]
    const period = this.pathLength
    const count = Math.min(left.length, right.length)
    for (let i = 0; i < count; i += 1) {
      const viewS = clamp((left[i] + right[i]) / 2 - 2.05, this.sMin, period)
      if (viewS - bays[bays.length - 1] > 1.6) bays.push(Math.round(viewS * 100) / 100)
    }
    return bays
  }

  _setupRenderer() {
    const width = this.container.clientWidth || window.innerWidth
    const height = this.container.clientHeight || window.innerHeight

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    this.dpr = Math.min(window.devicePixelRatio || 1, width < 768 ? 1.6 : 2)
    this.renderer.setPixelRatio(this.dpr)
    this.renderer.setSize(width, height)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 0.99
    this.renderer.setClearColor(0xf2e7d6, 1)

    const canvas = this.renderer.domElement
    canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none;cursor:grab;'
    canvas.setAttribute('aria-hidden', 'true')
    this.container.appendChild(canvas)
    this.canvas = canvas
    this.width = width
    this.height = height
  }

  _setupScene() {
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0xf2e7d6)
    this.scene.fog = new THREE.Fog(0xf3e8d8, 23, 55)

    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const room = new RoomEnvironment()
    this.envRenderTarget = pmrem.fromScene(room, 0.04)
    this.scene.environment = this.envRenderTarget.texture
    this.scene.environmentIntensity = 0.38
    room.dispose?.()
    pmrem.dispose()

    this.camera = new THREE.PerspectiveCamera(50, this.width / this.height, 0.08, 140)
    this.camera.position.set(0, EYE_HEIGHT, this.sMin)
  }

  _buildArchitecture() {
    const L = this.pathLength
    const sStart = -ARCH_LAP_BEHIND * L
    const sEnd = ARCH_LAP_AHEAD * L
    const segments = Math.max(480, Math.round((sEnd - sStart) * 4))
    const samples = []
    for (let i = 0; i <= segments; i += 1) {
      const s = sStart + ((sEnd - sStart) * i) / segments
      samples.push(this._sampleWorld(s))
    }
    this.samples = samples

    this.wallTexture = createWallTexture()
    this.woodTexture = createWoodTexture()
    this.shadowTexture = createShadowTexture()
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy()
    this.anisotropy = Math.min(8, maxAniso)
    this.wallTexture.anisotropy = this.anisotropy
    this.woodTexture.anisotropy = this.anisotropy
    this.shadowTexture.anisotropy = this.anisotropy
    this.loader = new THREE.TextureLoader()

    this.woodMat = new THREE.MeshPhysicalMaterial({
      map: this.woodTexture,
      color: 0xffffff,
      roughness: 0.4,
      metalness: 0,
      clearcoat: 0.38,
      clearcoatRoughness: 0.4,
      envMapIntensity: 0.9,
    })
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTexture,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      toneMapped: false,
    })
    this.hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
      side: THREE.DoubleSide,
    })
    this.frameMats.push(this.woodMat, this.shadowMat, this.hitMat)

    const wallMat = new THREE.MeshStandardMaterial({
      map: this.wallTexture,
      color: 0xfff6ea,
      roughness: 0.95,
      metalness: 0,
      envMapIntensity: 0.28,
    })
    const floorMat = new THREE.MeshPhysicalMaterial({
      color: 0xcd9e5f,
      roughness: 0.52,
      metalness: 0,
      clearcoat: 0.16,
      clearcoatRoughness: 0.5,
      envMapIntensity: 0.48,
    })
    const ceilingMat = new THREE.MeshBasicMaterial({
      color: 0xf3e9db,
    })
    this.archMats.push(wallMat, floorMat, ceilingMat)

    const floorGeo = this._buildFloorGeometry(samples, 0)
    const ceilingGeo = this._buildFloorGeometry(samples, WALL_HEIGHT, true)
    const leftGeo = this._buildWallGeometry(samples, 'left')
    const rightGeo = this._buildWallGeometry(samples, 'right')
    this.archGeos.push(floorGeo, ceilingGeo, leftGeo, rightGeo)

    this.scene.add(new THREE.Mesh(floorGeo, floorMat))
    this.scene.add(new THREE.Mesh(ceilingGeo, ceilingMat))
    this.scene.add(new THREE.Mesh(leftGeo, wallMat))
    this.scene.add(new THREE.Mesh(rightGeo, wallMat))

    // End caps close the hall so looking back never reveals an empty void.
    const capMat = wallMat.clone()
    capMat.side = THREE.DoubleSide
    this.archMats.push(capMat)
    const first = samples[0]
    const last = samples[samples.length - 1]
    this.scene.add(new THREE.Mesh(this._buildCapGeometry(first), capMat))
    this.scene.add(new THREE.Mesh(this._buildCapGeometry(last), capMat))
  }

  _buildFloorGeometry(samples, y, flip = false) {
    const count = samples.length
    const positions = new Float32Array(count * 2 * 3)
    const uvs = new Float32Array(count * 2 * 2)
    const indices = []

    for (let i = 0; i < count; i += 1) {
      const sample = samples[i]
      const o = i * 6
      positions[o] = sample.left.x
      positions[o + 1] = y
      positions[o + 2] = sample.left.z
      positions[o + 3] = sample.rightEdge.x
      positions[o + 4] = y
      positions[o + 5] = sample.rightEdge.z

      const u = sample.arc / 3
      uvs[i * 4] = 0
      uvs[i * 4 + 1] = u
      uvs[i * 4 + 2] = 1
      uvs[i * 4 + 3] = u
    }

    for (let i = 0; i < count - 1; i += 1) {
      const a = i * 2
      const b = a + 1
      const c = a + 2
      const d = a + 3
      if (flip) indices.push(a, c, b, b, c, d)
      else indices.push(a, b, c, b, d, c)
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    return geometry
  }

  _buildWallGeometry(samples, side) {
    const count = samples.length
    const positions = new Float32Array(count * 2 * 3)
    const uvs = new Float32Array(count * 2 * 2)
    const indices = []
    const isLeft = side === 'left'

    for (let i = 0; i < count; i += 1) {
      const sample = samples[i]
      const p = isLeft ? sample.left : sample.rightEdge
      const o = i * 6
      positions[o] = p.x
      positions[o + 1] = 0
      positions[o + 2] = p.z
      positions[o + 3] = p.x
      positions[o + 4] = WALL_HEIGHT
      positions[o + 5] = p.z

      const u = sample.arc / 3.2
      uvs[i * 4] = u
      uvs[i * 4 + 1] = 0
      uvs[i * 4 + 2] = u
      uvs[i * 4 + 3] = 1
    }

    for (let i = 0; i < count - 1; i += 1) {
      const bottom = i * 2
      const top = bottom + 1
      const nextBottom = bottom + 2
      const nextTop = bottom + 3
      if (isLeft) indices.push(bottom, nextBottom, top, nextBottom, nextTop, top)
      else indices.push(bottom, top, nextBottom, nextBottom, top, nextTop)
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    return geometry
  }

  _buildCapGeometry(sample) {
    const l = sample.left
    const r = sample.rightEdge
    const positions = new Float32Array([
      l.x, 0, l.z,
      l.x, WALL_HEIGHT, l.z,
      r.x, WALL_HEIGHT, r.z,
      r.x, 0, r.z,
    ])
    const uvs = new Float32Array([0, 0, 0, 1, 1, 1, 1, 0])
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    geometry.computeVertexNormals()
    this.archGeos.push(geometry)
    return geometry
  }

  _setupLights() {
    RectAreaLightUniformsLib.init()

    const hemi = new THREE.HemisphereLight(0xfff3e2, 0xe0c7a0, 0.9)
    this.scene.add(hemi)

    // Mirrored across every repeated batch so the lighting wraps seamlessly.
    const stations = [5.2, 16.4, 27.6]
    const laps = [-ARCH_LAP_BEHIND, -1, 0, 1, ARCH_LAP_BEHIND, ARCH_LAP_AHEAD]
    for (const lap of laps) {
      for (const s of stations) {
        const sample = this._sampleWorld(lap * this.pathLength + s)
        const light = new THREE.RectAreaLight(0xffe6c4, 0.98, 3.6, 1.1)
        light.position.set(sample.pos.x, WALL_HEIGHT - 0.26, sample.pos.z)
        this.scene.add(light)
        light.lookAt(sample.pos.x + sample.tangent.x * 0.04, 0, sample.pos.z + sample.tangent.z * 0.04)
        this.lights.push(light)
      }
    }
  }

  _setupPost() {
    this.composer = new EffectComposer(this.renderer)
    this.composer.renderTarget1.samples = 4
    this.composer.renderTarget2.samples = 4

    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(this.width, this.height), 0.14, 0.66, 0.85)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())

    this.composer.setPixelRatio(this.dpr)
    this.composer.setSize(this.width, this.height)
  }

  /* ------------------------------------------------------------------ */
  /* Geometry helpers                                                    */
  /* ------------------------------------------------------------------ */

  _getLayout(artwork) {
    const aspect = artwork.displayAspect || clamp(artwork.aspect || 4 / 5, 0.64, 1.6)
    const scale = artwork.scale || 1
    let w
    let h
    if (aspect < 1) {
      h = 1.44 * scale
      w = h * aspect
    } else {
      w = 1.54 * scale
      h = w / aspect
    }
    const outerW = w + FRAME_BORDER * 2
    const outerH = h + FRAME_BORDER * 2
    const centerY = FRAME_BOTTOM + outerH / 2
    const capW = clamp(outerW * 0.88, 0.66, 1.14)
    const capH = capW / 4
    const capCenterY = FRAME_BOTTOM - 0.115 - capH / 2
    const capCenterX = -outerW / 2 + capW / 2
    return { aspect, w, h, outerW, outerH, centerY, capW, capH, capCenterY, capCenterX }
  }

  _loadVideoTexture(artwork) {
    return new Promise((resolve) => {
      const video = document.createElement('video')
      video.src = artwork.src
      video.muted = true
      video.loop = true
      video.playsInline = true
      video.autoplay = true
      video.preload = 'auto'
      video.setAttribute('playsinline', '')
      video.setAttribute('aria-hidden', 'true')

      let settled = false
      const fail = (error) => {
        if (settled) return
        settled = true
        console.warn(`[gallery] Could not play "${artwork.title}", using a fallback card.`, error)
        this._stopVideo(video)
        resolve({ texture: createFallbackTexture(artwork), video: null })
      }

      video.addEventListener(
        'loadeddata',
        () => {
          if (settled) return
          settled = true
          const texture = new THREE.VideoTexture(video)
          video.play().catch((error) => {
            // Autoplay may still be blocked; the first frame remains on the wall.
            console.warn(`[gallery] Could not autoplay "${artwork.title}".`, error)
          })
          resolve({ texture, video })
        },
        { once: true },
      )
      video.addEventListener('error', () => fail(new Error('Video failed to load')), { once: true })
      video.load()
    })
  }

  _stopVideo(video) {
    if (!video) return
    try {
      video.pause()
      video.removeAttribute('src')
      video.load()
    } catch {
      /* already torn down */
    }
  }

  async _loadTexture(artwork) {
    let texture
    let video = null
    if (artwork.isVideo) {
      ;({ texture, video } = await this._loadVideoTexture(artwork))
    } else {
      try {
        texture = await this.loader.loadAsync(artwork.src)
      } catch (error) {
        console.warn(`[gallery] Could not load "${artwork.title}", using a fallback card.`, error)
        texture = createFallbackTexture(artwork)
      }
    }
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = this.anisotropy
    texture.wrapS = THREE.ClampToEdgeWrapping
    texture.wrapT = THREE.ClampToEdgeWrapping

    const { aspect } = this._getLayout(artwork)
    const natural = artwork.naturalAspect || artwork.aspect || aspect
    if (natural > aspect + 0.004) {
      const ratio = aspect / natural
      texture.repeat.set(ratio, 1)
      texture.offset.set((1 - ratio) / 2, 0)
    } else if (natural < aspect - 0.004) {
      const ratio = natural / aspect
      texture.repeat.set(1, ratio)
      texture.offset.set(0, (1 - ratio) / 2)
    }
    texture.needsUpdate = true
    return { texture, video }
  }

  /** Textures, materials and geometries shared by every repeated instance. */
  _buildArtworkAssets(artwork, texture, video = null) {
    const layout = this._getLayout(artwork)

    // soft contact shadow
    const shadowGeo = new THREE.PlaneGeometry(layout.outerW + 0.66, layout.outerH + 0.66)

    // honey-oak extruded frame
    const shape = new THREE.Shape()
    const ow = layout.outerW / 2
    const oh = layout.outerH / 2
    shape.moveTo(-ow, -oh)
    shape.lineTo(ow, -oh)
    shape.lineTo(ow, oh)
    shape.lineTo(-ow, oh)
    shape.closePath()

    const hole = new THREE.Path()
    const iw = layout.w / 2
    const ih = layout.h / 2
    hole.moveTo(-iw, -ih)
    hole.lineTo(-iw, ih)
    hole.lineTo(iw, ih)
    hole.lineTo(iw, -ih)
    hole.closePath()
    shape.holes.push(hole)

    const frameGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.048,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
      curveSegments: 1,
      steps: 1,
    })
    frameGeo.computeBoundingBox()
    const bb = frameGeo.boundingBox
    frameGeo.scale(layout.outerW / (bb.max.x - bb.min.x), layout.outerH / (bb.max.y - bb.min.y), 1)
    frameGeo.computeBoundingBox()
    const zMin = frameGeo.boundingBox.min.z
    const frameDepth = frameGeo.boundingBox.max.z - zMin
    frameGeo.translate(0, 0, -zMin)
    frameGeo.computeVertexNormals()
    this.frameGeos.push(frameGeo)

    // photograph or film
    const imageGeo = new THREE.PlaneGeometry(layout.w, layout.h)
    const imageMat = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.6,
      metalness: 0,
      envMapIntensity: 0.35,
    })

    // printed wall label
    const captionTexture = createCaptionTexture(artwork)
    captionTexture.colorSpace = THREE.SRGBColorSpace
    captionTexture.anisotropy = this.anisotropy
    const capGeo = new THREE.PlaneGeometry(layout.capW, layout.capH)
    const capMat = new THREE.MeshBasicMaterial({
      map: captionTexture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })

    // generous invisible hit area for pleasant clicking
    const hitGeo = new THREE.PlaneGeometry(layout.outerW + 0.24, layout.outerH + 0.24)

    return {
      layout,
      frameDepth,
      texture,
      video,
      captionTexture,
      imageMat,
      capMat,
      geos: [shadowGeo, frameGeo, imageGeo, capGeo, hitGeo],
      shadowGeo,
      frameGeo,
      imageGeo,
      capGeo,
      hitGeo,
    }
  }

  _buildArtworkInstance(artwork, assets, lap) {
    const { layout, frameDepth } = assets
    const sample = this._sampleWorld(lap * this.pathLength + artwork.s)
    const isLeft = artwork.side === 'left'

    // Local +Z faces into the corridor, local +X is "screen right" when viewed head-on.
    const inward = isLeft ? sample.right.clone() : sample.right.clone().negate()
    const screenRight = isLeft ? sample.tangent.clone() : sample.tangent.clone().negate()
    const wallPoint = sample.pos
      .clone()
      .addScaledVector(sample.right, isLeft ? -HALF_WIDTH : HALF_WIDTH)
    wallPoint.y = 0

    const group = new THREE.Group()
    group.position.copy(wallPoint)
    group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(screenRight, UP, inward))

    const shadowMesh = new THREE.Mesh(assets.shadowGeo, this.shadowMat)
    shadowMesh.position.set(0.012, layout.centerY - 0.012, 0.015)
    group.add(shadowMesh)

    const frameMesh = new THREE.Mesh(assets.frameGeo, this.woodMat)
    frameMesh.position.set(0, layout.centerY, 0)
    group.add(frameMesh)

    const imageMesh = new THREE.Mesh(assets.imageGeo, assets.imageMat)
    imageMesh.position.set(0, layout.centerY, frameDepth * 0.62)
    group.add(imageMesh)

    const captionMesh = new THREE.Mesh(assets.capGeo, assets.capMat)
    // Cleared from the wall slightly so the curved plaster never swallows the outer letters.
    captionMesh.position.set(layout.capCenterX, layout.capCenterY, 0.03)
    group.add(captionMesh)

    const hitMesh = new THREE.Mesh(assets.hitGeo, this.hitMat)
    hitMesh.position.set(0, layout.centerY, frameDepth + 0.03)
    hitMesh.userData.artId = artwork.id
    group.add(hitMesh)
    this.hitMeshes.push(hitMesh)

    const runtime = {
      art: artwork,
      lap,
      group,
      layout,
      sample,
      inward,
      screenRight,
      centerWorld: group.position.clone().addScaledVector(UP, layout.centerY),
      hitMesh,
      video: assets.video,
      assets,
    }
    hitMesh.userData.runtime = runtime
    return runtime
  }

  _findSlot(artwork) {
    const layout = this._getLayout(artwork)
    const half = layout.outerW / 2
    const period = this.pathLength
    const maxS = period - 1.4
    const pref = clamp(this._wrapS(this.rail.sTarget) + 2.3, ART_MIN_S, maxS)
    const existing = [...this.runtimes.values()].map((runtime) => ({
      side: runtime.art.side,
      s: runtime.art.s,
      half: runtime.layout.outerW / 2,
    }))
    const preferredSide = this.runtimes.size % 2 === 0 ? 'left' : 'right'

    let best = null
    for (let s = ART_MIN_S; s <= maxS + 0.001; s += 0.2) {
      for (const side of ['left', 'right']) {
        const crowded = existing.some(
          (item) => item.side === side && Math.abs(item.s - s) < item.half + half + 0.72,
        )
        if (crowded) continue
        let score = Math.abs(s - pref) + (side === preferredSide ? 0 : 0.28)
        if (s < this._wrapS(this.rail.s) + 0.7) score += 2.4
        if (!best || score < best.score) best = { side, s, score }
      }
    }
    return best ? { side: best.side, s: Math.round(best.s * 100) / 100 } : null
  }

  /* ------------------------------------------------------------------ */
  /* Camera & navigation                                                 */
  /* ------------------------------------------------------------------ */

  _nearestBay(s) {
    const L = this.pathLength
    const wrapped = this._wrapS(s)
    let index = 0
    let delta = Infinity
    for (let i = 0; i < this.bays.length; i += 1) {
      let d = this.bays[i] - wrapped
      if (d > L / 2) d -= L
      if (d < -L / 2) d += L
      if (Math.abs(d) < Math.abs(delta)) {
        index = i
        delta = d
      }
    }
    return { index, delta }
  }

  _railDesired() {
    const sample = this._sampleAt(this.rail.s)
    const eye = sample.pos.clone().addScaledVector(UP, EYE_HEIGHT)

    let idleYaw = 0
    let idlePitch = 0
    if (!this.reducedMotion) {
      idleYaw = Math.sin(this.clockTime * 0.21) * 0.007 + Math.sin(this.clockTime * 0.13 + 1.3) * 0.004
      idlePitch = Math.sin(this.clockTime * 0.17 + 0.6) * 0.0035
      eye.y += Math.sin(this.clockTime * 0.45) * 0.006
    }

    const yaw = this.rail.yaw + idleYaw
    const pitch = clamp(this.rail.pitch + idlePitch, -0.6, 0.7)
    const direction = sample.tangent.clone().applyAxisAngle(UP, -yaw)
    direction.y = 0
    direction.normalize()
    direction.y = Math.tan(pitch)
    direction.normalize()

    return { pos: eye, look: eye.clone().addScaledVector(direction, 7) }
  }

  _computeFocusView(runtime) {
    const fov = THREE.MathUtils.degToRad(this.camera.fov)
    const widePanel = this.width > 900 && this.width / this.height > 1.05
    const fill = widePanel ? 0.56 : 0.47
    let distance = (runtime.layout.outerH * 1.06) / (2 * Math.tan(fov / 2) * fill)
    distance = clamp(distance, 1.35, HALF_WIDTH * 2 - 0.9)

    const pos = runtime.centerWorld.clone().addScaledVector(runtime.inward, distance)
    const visibleWidth = 2 * distance * Math.tan(fov / 2) * this.camera.aspect
    const panelFraction = widePanel ? Math.min(0.3, 360 / this.width) : 0
    const shift = visibleWidth * panelFraction * 0.5
    const look = runtime.centerWorld.clone().addScaledVector(runtime.screenRight, shift)
    return { pos, look }
  }

  focusArtwork(id, lap = null) {
    const primary = this.runtimes.get(id)
    if (!primary) return false
    let runtime = primary
    const copies = this.copyRuntimes.filter((entry) => entry.art.id === id)
    if (copies.length) {
      if (lap !== null && lap !== undefined) {
        runtime = copies.find((entry) => entry.lap === lap) || primary
      } else {
        let bestDist = Infinity
        for (const copy of copies) {
          const dist = copy.centerWorld.distanceToSquared(this.curPos || primary.centerWorld)
          if (dist < bestDist) {
            bestDist = dist
            runtime = copy
          }
        }
      }
    }
    if (this.focusTarget?.video && this.focusTarget !== runtime) {
      this.focusTarget.video.muted = true
    }
    this.mode = 'focus'
    this.focusTarget = runtime
    this.focusView = this._computeFocusView(runtime)
    this.pointer.down = false
    this.pointer.moved = false
    this._clearHover()
    this._updateCursor()
    return true
  }

  closeFocus() {
    if (this.mode !== 'focus') return
    const runtime = this.focusTarget
    if (runtime) {
      if (runtime.video) {
        runtime.video.muted = true
        runtime.video.playbackRate = 1
      }
      // Step back just in front of the work you were viewing, so the hall resumes beside it.
      const anchor = Math.max(runtime.art.s - 1.75, this.sMin - 0.4)
      const s = runtime.lap * this.pathLength + anchor
      this.rail.s = s
      this.rail.sTarget = s
      this.lastRailLap = Math.floor(s / this.pathLength)
    }
    this.rail.yaw = 0
    this.rail.yawTarget = 0
    this.rail.pitch = 0
    this.rail.pitchTarget = 0
    this.mode = 'rail'
    this.focusTarget = null
    this.focusView = null
    this._updateCursor()
    // The hall repeats every period, so hopping back to the matching base-period
    // position looks identical on screen.
    const desired = this._railDesired()
    if (this.curPos && this.curLook) {
      this.curPos.copy(desired.pos)
      this.curLook.copy(desired.look)
    }
    this._emitNavigate(true)
  }

  step(direction) {
    if (this.mode !== 'rail') return
    const L = this.pathLength
    const { index, delta } = this._nearestBay(this.rail.sTarget)
    const currentGlobal = this.rail.sTarget + delta
    const nextIndex = (index + direction + this.bays.length) % this.bays.length
    let nextGlobal = currentGlobal - this.bays[index] + this.bays[nextIndex]
    if (direction > 0 && nextGlobal <= currentGlobal + 0.05) nextGlobal += L
    if (direction < 0 && nextGlobal >= currentGlobal - 0.05) nextGlobal -= L
    this.rail.sTarget = nextGlobal
    this.callbacks.onInteract?.()
    this._emitNavigate()
  }

  goHome() {
    if (this.mode === 'focus') this.closeFocus()
    const L = this.pathLength
    const lap = Math.round((this.rail.sTarget - this.sMin) / L)
    this.rail.sTarget = lap * L + this.sMin
    this.rail.yawTarget = 0
    this.rail.pitchTarget = 0
    this._emitNavigate(true)
  }

  _emitNavigate(force = false) {
    const L = this.pathLength
    const progress = clamp(this._wrapS(this.rail.s) / L, 0, 1)
    const targetProgress = clamp(this._wrapS(this.rail.sTarget) / L, 0, 1)
    const { index: bayIndex } = this._nearestBay(this.rail.sTarget)
    const key = `${bayIndex}|${progress.toFixed(3)}|${targetProgress.toFixed(3)}`
    if (!force && key === this.lastNavKey) return
    this.lastNavKey = key
    this.callbacks.onNavigate?.({
      bayIndex,
      bayCount: this.bays.length,
      progress,
      targetProgress,
      s: this._wrapS(this.rail.s),
      period: L,
    })
  }

  /* ------------------------------------------------------------------ */
  /* Events                                                              */
  /* ------------------------------------------------------------------ */

  _bindEvents() {
    const canvas = this.canvas
    canvas.addEventListener('pointerdown', this._onPointerDown)
    canvas.addEventListener('pointermove', this._onPointerMove)
    canvas.addEventListener('pointerup', this._onPointerUp)
    canvas.addEventListener('pointercancel', this._onPointerUp)
    canvas.addEventListener('pointerleave', this._onPointerLeave)
    canvas.addEventListener('wheel', this._onWheel, { passive: false })
    canvas.addEventListener('webglcontextlost', this._onContextLost)
    window.addEventListener('blur', this._onWindowBlur)

    this._resizeObserver = new ResizeObserver(() => this._resize())
    this._resizeObserver.observe(this.container)
  }

  _onContextLost(event) {
    event.preventDefault()
    this.callbacks.onError?.('The 3D context was lost. Please reload the gallery.')
  }

  _onWindowBlur() {
    if (this.pointer.down) {
      this.pointer.down = false
      this.pointer.moved = false
      this._updateCursor()
    }
  }

  _onPointerDown(event) {
    if (this.mode !== 'rail') return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    this.pointer.down = true
    this.pointer.moved = false
    this.pointer.id = event.pointerId
    this.pointer.startX = event.clientX
    this.pointer.startY = event.clientY
    this.pointer.startYaw = this.rail.yawTarget
    this.pointer.startPitch = this.rail.pitchTarget
    try {
      this.canvas.setPointerCapture(event.pointerId)
    } catch {
      /* older browsers */
    }
    this.callbacks.onInteract?.()
    this._updateCursor()
  }

  _onPointerMove(event) {
    if (this.pointer.down && event.pointerId === this.pointer.id) {
      const dx = event.clientX - this.pointer.startX
      const dy = event.clientY - this.pointer.startY
      if (Math.abs(dx) + Math.abs(dy) > 5) this.pointer.moved = true
      if (this.pointer.moved) {
        // "Grab the world" feel: drag left to look right, drag down to look up.
        this.rail.yawTarget = clamp(this.pointer.startYaw - dx * 0.0031, -1.18, 1.18)
        this.rail.pitchTarget = clamp(this.pointer.startPitch + dy * 0.0024, -0.32, 0.38)
        this._updateCursor()
      }
      return
    }
    if (this.mode !== 'rail') return
    this._hoverAt(event.clientX, event.clientY)
  }

  _onPointerUp(event) {
    if (!this.pointer.down || event.pointerId !== this.pointer.id) return
    const wasClick = !this.pointer.moved
    this.pointer.down = false
    this.pointer.moved = false
    try {
      this.canvas.releasePointerCapture(event.pointerId)
    } catch {
      /* ignore */
    }
    if (wasClick && this.mode === 'rail') {
      const runtime = this._pick(event.clientX, event.clientY)
      if (runtime) {
        this._clearHover()
        this.callbacks.onSelect?.(runtime.art, runtime.lap)
        return
      }
    }
    this._updateCursor()
    if (this.mode === 'rail' && event.pointerType === 'mouse') {
      this._hoverAt(event.clientX, event.clientY)
    }
  }

  _onPointerLeave() {
    if (!this.pointer.down) this._clearHover()
  }

  _onWheel(event) {
    if (this.mode !== 'rail') return
    if (event.ctrlKey) {
      event.preventDefault()
      return
    }
    event.preventDefault()
    let delta = event.deltaY
    if (event.deltaMode === 1) delta *= 28
    else if (event.deltaMode === 2) delta *= 320
    delta = clamp(delta, -190, 190)
    this.rail.sTarget += delta * 0.0085
    this.callbacks.onInteract?.()
    this._emitNavigate()
  }

  _pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect()
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    )
    this.raycaster.setFromCamera(this.ndc, this.camera)
    const hits = this.raycaster.intersectObjects(this.hitMeshes, false)
    if (!hits.length || hits[0].distance > 11.5) return null
    return hits[0].object.userData.runtime || null
  }

  _hoverAt(clientX, clientY) {
    const art = this._pick(clientX, clientY)?.art ?? null
    const id = art?.id ?? null
    if (id !== this.hoverId) {
      this.hoverId = id
      this.callbacks.onHover?.(art, clientX, clientY)
      this._updateCursor()
    } else if (art) {
      this.callbacks.onHover?.(art, clientX, clientY)
    }
  }

  _clearHover() {
    if (this.hoverId === null) return
    this.hoverId = null
    this.callbacks.onHover?.(null, 0, 0)
  }

  _updateCursor() {
    if (!this.canvas) return
    if (this.mode !== 'rail') {
      this.canvas.style.cursor = 'default'
      return
    }
    if (this.pointer.down) {
      this.canvas.style.cursor = this.pointer.moved ? 'grabbing' : 'grab'
    } else {
      this.canvas.style.cursor = this.hoverId ? 'pointer' : 'grab'
    }
  }

  _resize() {
    if (this.disposed || !this.renderer) return
    const width = this.container.clientWidth || window.innerWidth
    const height = this.container.clientHeight || window.innerHeight
    if (!width || !height) return
    this.width = width
    this.height = height

    const aspect = width / height
    this.camera.aspect = aspect
    const hFov = THREE.MathUtils.degToRad(82)
    const vFov = clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hFov / 2) / aspect)), 48, 72)
    this.camera.fov = vFov
    this.camera.updateProjectionMatrix()

    this.dpr = Math.min(window.devicePixelRatio || 1, width < 768 ? 1.6 : 2)
    this.renderer.setPixelRatio(this.dpr)
    this.renderer.setSize(width, height)
    if (this.composer) {
      this.composer.setPixelRatio(this.dpr)
      this.composer.setSize(width, height)
    }
    if (this.mode === 'focus' && this.focusTarget) {
      this.focusView = this._computeFocusView(this.focusTarget)
    }
  }

  /* ------------------------------------------------------------------ */
  /* Frame loop                                                          */
  /* ------------------------------------------------------------------ */

  _frame(now) {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this._frame)

    const dt = Math.min((now - (this.lastTime || now)) / 1000, 0.05)
    this.lastTime = now
    if (dt <= 0) return
    this.clockTime += dt

    if (this.autoTour && this.mode === 'rail') {
      this.rail.sTarget += TOUR_SPEED * this.tourSpeed * dt
    }

    const lookLambda = this.reducedMotion ? 16 : 6.5
    this.rail.yaw = damp(this.rail.yaw, this.rail.yawTarget, lookLambda, dt)
    this.rail.pitch = damp(this.rail.pitch, this.rail.pitchTarget, lookLambda, dt)
    this.rail.s = damp(this.rail.s, this.rail.sTarget, this.reducedMotion ? 10 : 2.8, dt)

    const lapNow = Math.floor(this.rail.s / this.pathLength)
    const wrappedLap = lapNow !== this.lastRailLap
    this.lastRailLap = lapNow

    let desiredPos
    let desiredLook
    let positionLambda
    if (this.mode === 'focus' && this.focusView) {
      desiredPos = this.focusView.pos
      desiredLook = this.focusView.look
      positionLambda = this.reducedMotion ? 12 : 3.3
    } else {
      const desired = this._railDesired()
      desiredPos = desired.pos
      desiredLook = desired.look
      positionLambda = this.reducedMotion ? 14 : 4.4
    }

    if (this.mode === 'rail' && wrappedLap) {
      // The corridor repeats every period, so the matching canonical spot is
      // visually identical: snap instead of gliding back through the hall.
      this.curPos.copy(desiredPos)
      this.curLook.copy(desiredLook)
    } else {
      const k = 1 - Math.exp(-positionLambda * dt)
      this.curPos.lerp(desiredPos, k)
      this.curLook.lerp(desiredLook, k)
    }
    this.camera.position.copy(this.curPos)
    this.camera.lookAt(this.curLook)

    this.composer.render()
    this._emitNavigate()
  }
}
