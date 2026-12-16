<script setup>
import { ref, shallowRef, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import GalleryScene from './gallery/GalleryScene.js'
import { defaultArtworks, EXHIBITION } from './data/artworks.js'
import ArtworkPanel from './components/ArtworkPanel.vue'
import UploadDialog from './components/UploadDialog.vue'
import Timeline from './components/Timeline.vue'
import { readCaptureTime } from './utils/captureTime.js'

const SLOT_POOL = defaultArtworks
  .map(({ side, s, scale }) => ({ side, s, scale }))
  .sort((a, b) => a.s - b.s)

function toTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return Date.now()
}

/** Sort by real capture time and lay the works out along the hall in that order. */
function prepareInitialWorks(list) {
  return list
    .map((artwork) => ({ ...artwork, capturedAt: toTimestamp(artwork.capturedAt ?? artwork.date) }))
    .sort((a, b) => a.capturedAt - b.capturedAt)
    .map((artwork, index) => {
      const slot = SLOT_POOL[index]
      return slot ? { ...artwork, side: slot.side, s: slot.s, scale: slot.scale } : artwork
    })
}

const TOUR_SPEEDS = [1, 1.5, 2, 3]

const stageEl = ref(null)
const works = ref(prepareInitialWorks(defaultArtworks))
const ready = ref(false)
const loadProgress = ref(0)
const initError = ref('')
const focused = ref(null)
const hovered = ref(null)
const hoverPos = ref({ x: 0, y: 0 })
const uploadOpen = ref(false)
const toast = ref('')
const hintDismissed = ref(false)
const tourOn = ref(false)
const tourSpeed = ref(1)
const speedOpen = ref(false)
const speedWrapEl = ref(null)
const focusedVideoEl = shallowRef(null)
const nav = ref({ bayIndex: 0, bayCount: 1, progress: 0, targetProgress: 0, s: 0, period: 1 })

const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)')
let reducedMotion = Boolean(reducedMotionQuery?.matches)

let scene = null
let disposed = false
let toastTimer = 0
let hintTimer = 0
const ownedUrls = new Set()

const pad = (value) => String(value).padStart(2, '0')

const focusedIndex = computed(() =>
  focused.value ? works.value.findIndex((artwork) => artwork.id === focused.value.id) : -1,
)
const canPrev = computed(() => focusedIndex.value > 0)
const canNext = computed(() => focusedIndex.value >= 0 && focusedIndex.value < works.value.length - 1)
const showHint = computed(
  () => ready.value && !hintDismissed.value && !focused.value && !uploadOpen.value,
)
const tipStyle = computed(() => ({
  left: `${Math.min(Math.max(hoverPos.value.x + 18, 12), window.innerWidth - 250)}px`,
  top: `${Math.min(Math.max(hoverPos.value.y + 18, 74), window.innerHeight - 64)}px`,
}))

function showToast(message, duration = 3200) {
  window.clearTimeout(toastTimer)
  toast.value = message
  if (duration > 0) {
    toastTimer = window.setTimeout(() => {
      toast.value = ''
    }, duration)
  }
}

function startHintTimer() {
  window.clearTimeout(hintTimer)
  hintTimer = window.setTimeout(() => {
    hintDismissed.value = true
  }, 12000)
}

function dismissHint() {
  if (hintDismissed.value) return
  hintDismissed.value = true
  window.clearTimeout(hintTimer)
}

async function loadFonts() {
  if (!document.fonts) return
  try {
    await Promise.all([
      document.fonts.load('600 68px "Cormorant Garamond"'),
      document.fonts.load('500 36px "Cormorant Garamond"'),
      document.fonts.load('italic 400 68px "Cormorant Garamond"'),
      document.fonts.load('600 24px Manrope'),
      document.fonts.load('500 12px Manrope'),
      document.fonts.ready,
    ])
  } catch {
    /* fall back to system serif / sans stacks */
  }
}

async function boot() {
  initError.value = ''
  loadProgress.value = 0
  ready.value = false
  hintDismissed.value = false
  if (!stageEl.value) return

  await loadFonts()
  if (disposed) return

  try {
    const instance = new GalleryScene({
      container: stageEl.value,
      artworks: works.value,
      reducedMotion,
      callbacks: {
        onProgress: (value) => {
          loadProgress.value = Math.max(loadProgress.value, value)
        },
        onReady: () => {
          if (disposed || scene !== instance) return
          loadProgress.value = 1
          ready.value = true
          startHintTimer()
        },
        onNavigate: (payload) => {
          nav.value = payload
        },
        onHover: (art, x, y) => {
          hovered.value = art
          if (art) hoverPos.value = { x, y }
        },
        onSelect: (art, lap) => openArtwork(art, lap),
        onInteract: () => {
          dismissHint()
          pauseTour()
        },
        onError: (message) => {
          initError.value = message
          ready.value = false
        },
      },
    })
    scene = instance
    instance.setTourSpeed(tourSpeed.value)
    await instance.init()
  } catch (error) {
    console.error('[gallery] Failed to start the 3D scene', error)
    if (!disposed) {
      initError.value =
        'This browser could not start WebGL. Try updating your browser or enabling hardware acceleration.'
      ready.value = false
    }
  }
}

async function retryInit() {
  if (scene) {
    scene.dispose()
    scene = null
  }
  focused.value = null
  focusedVideoEl.value = null
  hovered.value = null
  tourOn.value = false
  initError.value = ''
  loadProgress.value = 0
  ready.value = false
  await nextTick()
  await boot()
}

function pauseTour() {
  if (!tourOn.value) return
  tourOn.value = false
  scene?.setAutoTour(false)
}

function toggleTour() {
  if (!scene || focused.value || uploadOpen.value) return
  tourOn.value = !tourOn.value
  scene.setAutoTour(tourOn.value)
  if (tourOn.value) dismissHint()
}

function setTourSpeed(value) {
  tourSpeed.value = value
  speedOpen.value = false
  scene?.setTourSpeed(value)
}

function onDocPointerDown(event) {
  if (!speedOpen.value) return
  if (speedWrapEl.value && !speedWrapEl.value.contains(event.target)) speedOpen.value = false
}

function openArtwork(artwork, lap = null) {
  if (!scene || !artwork) return
  pauseTour()
  if (!scene.focusArtwork(artwork.id, lap)) return
  focused.value = artwork
  focusedVideoEl.value = scene.getVideoElement(artwork.id)
  hovered.value = null
  dismissHint()
  uploadOpen.value = false
}

function closeFocus() {
  scene?.closeFocus()
  focused.value = null
  focusedVideoEl.value = null
}

function focusSibling(offset) {
  const next = works.value[focusedIndex.value + offset]
  if (next) openArtwork(next)
}

function step(direction) {
  if (uploadOpen.value) return
  scene?.step(direction)
}

function goHome() {
  if (uploadOpen.value) return
  focused.value = null
  hovered.value = null
  scene?.goHome()
}

function openUpload() {
  uploadOpen.value = true
  hovered.value = null
  dismissHint()
  scene?.setAutoTour(false)
}

function closeUpload() {
  uploadOpen.value = false
  if (tourOn.value && !focused.value) scene?.setAutoTour(true)
}

function formatMonthYear(date) {
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}

function titleFromFilename(filename) {
  const cleaned = filename
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned || /^(img|dsc|pxl|photo|image)[\s-]*\d+$/i.test(cleaned)) {
    return `New Memory, ${formatMonthYear(new Date())}`
  }
  return (cleaned.charAt(0).toUpperCase() + cleaned.slice(1)).slice(0, 52)
}

function readImageMeta(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => reject(new Error('Unable to read image'))
    image.src = url
  })
}

function readVideoMeta(url) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    const cleanup = () => {
      video.removeAttribute('src')
      video.load()
    }
    video.onloadedmetadata = () => {
      const width = video.videoWidth
      const height = video.videoHeight
      cleanup()
      if (width && height) resolve({ width, height })
      else reject(new Error('Unable to read video'))
    }
    video.onerror = () => {
      cleanup()
      reject(new Error('Unable to read video'))
    }
    video.src = url
  })
}

async function handleAddWorks(fileList) {
  uploadOpen.value = false
  if (!scene || !fileList?.length) return

  showToast(fileList.length > 1 ? `Hanging ${fileList.length} works in the hall…` : 'Hanging your work in the hall…', 8000)
  const added = []

  for (const file of fileList) {
    const url = URL.createObjectURL(file)
    try {
      const isVideo = file.type.startsWith('video/')
      const meta = isVideo ? await readVideoMeta(url) : await readImageMeta(url)
      const captured = await readCaptureTime(file)
      const aspect = meta.width / meta.height
      const artwork = {
        id: `upload-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: titleFromFilename(file.name),
        date: formatMonthYear(captured),
        capturedAt: captured.getTime(),
        location: 'Personal collection',
        description: isVideo
          ? 'A moving memory, freshly hung in the hall. Uploaded by you and framed in honey oak for everyone who wanders past.'
          : 'A new memory, freshly hung in the hall. Uploaded by you and framed in honey oak for everyone who wanders past.',
        src: url,
        aspect,
        displayAspect: Math.min(Math.max(aspect, 0.64), 1.6),
        naturalAspect: aspect,
        scale: 1,
        credit: '',
        isUpload: true,
        isVideo,
      }
      const placed = await scene.addArtwork(artwork)
      if (placed) {
        ownedUrls.add(url)
        added.push(artwork)
        works.value.push(artwork)
      } else {
        URL.revokeObjectURL(url)
      }
    } catch (error) {
      URL.revokeObjectURL(url)
      console.warn('[gallery] Could not hang uploaded file', file?.name, error)
    }
  }

  if (!added.length) {
    showToast('The walls are full for now — there is no room for another work.')
    return
  }

  works.value.sort((a, b) => (a.capturedAt ?? 0) - (b.capturedAt ?? 0))
  showToast(`${added.length} ${added.length === 1 ? 'work' : 'works'} added to the hall`)
  openArtwork(added[0])
}

function onMotionChange(event) {
  reducedMotion = event.matches
  scene?.setReducedMotion(reducedMotion)
}

function onKeydown(event) {
  if (event.defaultPrevented || uploadOpen.value) return

  if (event.key === 'Escape') {
    if (speedOpen.value) {
      speedOpen.value = false
      event.preventDefault()
      return
    }
    if (focused.value) {
      closeFocus()
      event.preventDefault()
    }
    return
  }

  const tag = event.target?.tagName?.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return

  if (focused.value) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'PageDown') {
      focusSibling(1)
      event.preventDefault()
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'PageUp') {
      focusSibling(-1)
      event.preventDefault()
    }
    return
  }

  if (event.key === 'ArrowDown' || event.key === 'PageDown') {
    step(1)
    event.preventDefault()
  } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
    step(-1)
    event.preventDefault()
  }
}

onMounted(async () => {
  reducedMotionQuery?.addEventListener?.('change', onMotionChange)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('pointerdown', onDocPointerDown, true)
  await nextTick()
  boot()
})

onBeforeUnmount(() => {
  disposed = true
  window.clearTimeout(toastTimer)
  window.clearTimeout(hintTimer)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('pointerdown', onDocPointerDown, true)
  reducedMotionQuery?.removeEventListener?.('change', onMotionChange)
  scene?.dispose()
  scene = null
  ownedUrls.forEach((url) => URL.revokeObjectURL(url))
  ownedUrls.clear()
})
</script>

<template>
  <main class="gallery-app" :class="{ 'is-focused': Boolean(focused) }">
    <div ref="stageEl" class="stage" aria-hidden="true"></div>
    <div class="scene-vignette" aria-hidden="true"></div>
    <div class="scene-grain" aria-hidden="true"></div>

    <header class="topbar">
      <a class="brand" href="#" aria-label="Mémoire — back to the entrance" @click.prevent="goHome">
        <span class="brand-mark" aria-hidden="true">M</span>
        <span class="brand-text">
          <span class="brand-name">Mémoire</span>
          <span class="brand-sub">A living photo gallery</span>
        </span>
      </a>

      <button class="upload-btn" type="button" aria-haspopup="dialog" @click="openUpload">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 2.5v11M2.5 8h11" />
        </svg>
        <span>Upload works</span>
      </button>
    </header>

    <section class="intro" :class="{ 'is-hidden': focused || !ready }" aria-label="Exhibition introduction">
      <h1>{{ EXHIBITION.titleLead }} <em>{{ EXHIBITION.titleEm }}</em></h1>
      <p class="intro-copy">{{ EXHIBITION.description }}</p>
      <div class="intro-rule" aria-hidden="true"></div>
      <p class="intro-meta">
        {{ works.length }} works on view <span aria-hidden="true">·</span> {{ EXHIBITION.meta }}
      </p>
    </section>

    <nav v-show="ready" class="tour" aria-label="Gallery navigation">
      <button
        class="tour-btn tour-btn--auto"
        :class="{ 'is-active': tourOn }"
        type="button"
        :aria-pressed="tourOn"
        :aria-label="tourOn ? 'Pause automated tour' : 'Start automated tour'"
        @click="toggleTour"
      >
        <svg v-if="tourOn" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M7 5v10M13 5v10" />
        </svg>
        <svg v-else class="is-play" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M7.5 5.2v9.6L15 10z" />
        </svg>
      </button>
      <button class="tour-btn" type="button" aria-label="Walk back one bay" @click="step(-1)">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M12.5 4.5 7 10l5.5 5.5" />
        </svg>
      </button>
      <div class="tour-info">
        <span class="tour-count" aria-live="polite">
          {{ pad(nav.bayIndex + 1) }} <i>/</i> {{ pad(nav.bayCount) }}
        </span>
        <div class="tour-track" aria-hidden="true">
          <span :style="{ transform: `scaleX(${nav.progress})` }"></span>
        </div>
      </div>
      <button class="tour-btn" type="button" aria-label="Walk forward one bay" @click="step(1)">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M7.5 4.5 13 10l-5.5 5.5" />
        </svg>
      </button>
      <div ref="speedWrapEl" class="tour-speed">
        <button
          class="tour-speed__btn"
          type="button"
          aria-haspopup="listbox"
          :aria-expanded="speedOpen"
          aria-label="Automated tour speed"
          @click="speedOpen = !speedOpen"
        >
          {{ tourSpeed }}×
        </button>
        <Transition name="speed">
          <ul v-if="speedOpen" class="tour-speed__menu" role="listbox" aria-label="Tour speed">
            <li v-for="speed in TOUR_SPEEDS" :key="speed">
              <button
                class="tour-speed__opt"
                :class="{ 'is-selected': speed === tourSpeed }"
                type="button"
                role="option"
                :aria-selected="speed === tourSpeed"
                @click="setTourSpeed(speed)"
              >
                {{ speed }}×
              </button>
            </li>
          </ul>
        </Transition>
      </div>
    </nav>

    <Timeline
      v-if="ready"
      :works="works"
      :wall-s="nav.s"
      :period="nav.period"
      :focused-id="focused?.id || null"
      @select="openArtwork"
    />

    <Transition name="hint">
      <div v-if="showHint" class="hint" role="note">
        <span class="hint-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d="M12 4v16M4 12h16" />
            <path d="m12 4 2.6 2.6M12 4 9.4 6.6M12 20l2.6-2.6M12 20l-2.6-2.6M4 12l2.6-2.6M4 12l2.6 2.6M20 12l-2.6-2.6M20 12l-2.6 2.6" />
          </svg>
        </span>
        <span>Drag to look around <i>·</i> Scroll to wander</span>
      </div>
    </Transition>

    <Transition name="tip">
      <div
        v-if="hovered && ready && !focused && !uploadOpen"
        class="cursor-tip"
        :style="tipStyle"
        aria-hidden="true"
      >
        <span class="cursor-tip-dot"></span>
        <span>{{ hovered.title }}</span>
      </div>
    </Transition>

    <Transition name="panel">
      <ArtworkPanel
        v-if="focused"
        :artwork="focused"
        :video-el="focusedVideoEl"
        :index="Math.max(focusedIndex, 0)"
        :total="works.length"
        :can-prev="canPrev"
        :can-next="canNext"
        @close="closeFocus"
        @prev="focusSibling(-1)"
        @next="focusSibling(1)"
      />
    </Transition>

    <Transition name="modal">
      <UploadDialog v-if="uploadOpen" @close="closeUpload" @add="handleAddWorks" />
    </Transition>

    <Transition name="toast">
      <div v-if="toast" class="toast" role="status" aria-live="polite">{{ toast }}</div>
    </Transition>

    <nav class="a11y-nav" aria-label="Works in this exhibition">
      <p>Works in this exhibition</p>
      <ul>
        <li v-for="(art, index) in works" :key="art.id">
          <button type="button" @click="openArtwork(art)">
            {{ pad(index + 1) }} — {{ art.title }}
          </button>
        </li>
      </ul>
    </nav>

    <Transition name="fade">
      <div v-if="!ready" class="loader" role="status" aria-live="polite">
        <div class="loader-inner">
          <span class="loader-mark" aria-hidden="true">M</span>
          <p class="loader-title">Mémoire</p>

          <template v-if="!initError">
            <p class="loader-sub">Preparing the gallery</p>
            <div class="loader-track" aria-hidden="true">
              <span :style="{ transform: `scaleX(${Math.max(loadProgress, 0.04)})` }"></span>
            </div>
            <p class="loader-pct">{{ Math.round(loadProgress * 100) }}%</p>
          </template>

          <div v-else class="loader-error">
            <p>{{ initError }}</p>
            <button class="pill-btn" type="button" @click="retryInit">Try again</button>
          </div>
        </div>
      </div>
    </Transition>
  </main>
</template>
