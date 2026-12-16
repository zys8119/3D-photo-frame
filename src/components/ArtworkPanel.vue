<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import VideoControls from './VideoControls.vue'

const props = defineProps({
  artwork: { type: Object, required: true },
  videoEl: { type: Object, default: null },
  index: { type: Number, default: 0 },
  total: { type: Number, default: 1 },
  canPrev: { type: Boolean, default: false },
  canNext: { type: Boolean, default: false },
})

defineEmits(['close', 'prev', 'next'])

const pad = (value) => String(value).padStart(2, '0')

const fullscreenOpen = ref(false)
const fullscreenEl = ref(null)
const fullscreenVideo = ref(null)
let resumeWall = false

function openFullscreen() {
  const wall = props.videoEl
  const target = fullscreenEl.value
  if (!wall || !target) return
  resumeWall = !wall.paused
  fullscreenOpen.value = true
  const el = fullscreenVideo.value
  if (el) {
    if (Number.isFinite(wall.currentTime)) el.currentTime = wall.currentTime
    el.volume = wall.volume
    el.muted = wall.muted
    el.playbackRate = wall.playbackRate
    el.play().catch(() => {})
  }
  wall.pause()
  const request = target.requestFullscreen || target.webkitRequestFullscreen
  try {
    const result = request?.call(target)
    if (result?.catch) result.catch(() => {})
  } catch {
    /* the fixed overlay still covers the viewport */
  }
}

function closeFullscreen() {
  if (!fullscreenOpen.value) return
  const el = fullscreenVideo.value
  const wall = props.videoEl
  if (wall && el) {
    if (Number.isFinite(el.currentTime)) wall.currentTime = el.currentTime
    wall.volume = el.volume
    wall.muted = el.muted
    wall.playbackRate = el.playbackRate
  }
  if (el) el.pause()
  fullscreenOpen.value = false
  if (document.fullscreenElement) document.exitFullscreen?.()?.catch?.(() => {})
  if (wall && resumeWall) wall.play().catch(() => {})
  resumeWall = false
}

function onFullscreenChange() {
  if (fullscreenOpen.value && !document.fullscreenElement) closeFullscreen()
}

function onFullscreenKey(event) {
  if (fullscreenOpen.value && event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeFullscreen()
  }
}

watch(
  () => props.artwork.id,
  () => {
    if (fullscreenOpen.value) closeFullscreen()
  },
)

onMounted(() => {
  document.addEventListener('fullscreenchange', onFullscreenChange)
  window.addEventListener('keydown', onFullscreenKey, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  window.removeEventListener('keydown', onFullscreenKey, true)
  if (fullscreenOpen.value) closeFullscreen()
})
</script>

<template>
  <aside
    class="art-panel"
    role="dialog"
    aria-modal="false"
    :aria-label="`${artwork.title} — work ${index + 1} of ${total}`"
  >
    <div class="art-panel__top">
      <p class="art-panel__eyebrow">
        Work No. {{ pad(index + 1) }} <span>/ {{ pad(total) }}</span>
      </p>
      <button class="icon-btn" type="button" aria-label="Close artwork details" @click="$emit('close')">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>

    <h2 class="art-panel__title">{{ artwork.title }}</h2>
    <p class="art-panel__meta">
      {{ artwork.date }} <span aria-hidden="true">·</span> {{ artwork.location }}
    </p>

    <div class="art-panel__rule" aria-hidden="true"></div>

    <p class="art-panel__desc">{{ artwork.description }}</p>

    <div v-if="artwork.isVideo && videoEl" class="art-panel__player">
      <VideoControls :video="videoEl" @fullscreen="openFullscreen" />
    </div>

    <p class="art-panel__credit">
      {{ artwork.credit ? `Photograph — ${artwork.credit}` : 'From your personal collection' }}
    </p>

    <div class="art-panel__actions">
      <button
        class="icon-btn"
        type="button"
        aria-label="Previous work"
        :disabled="!canPrev"
        @click="$emit('prev')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14.5 6 8.5 12l6 6" />
        </svg>
      </button>
      <button class="art-panel__back" type="button" @click="$emit('close')">Back to the hall</button>
      <button
        class="icon-btn"
        type="button"
        aria-label="Next work"
        :disabled="!canNext"
        @click="$emit('next')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9.5 6l6 6-6 6" />
        </svg>
      </button>
    </div>

    <Teleport to="body">
      <div
        v-show="fullscreenOpen"
        ref="fullscreenEl"
        class="video-fs"
        role="dialog"
        aria-modal="true"
        :aria-label="`${artwork.title} — fullscreen film`"
      >
        <video
          ref="fullscreenVideo"
          class="video-fs__video"
          :src="artwork.src"
          preload="metadata"
          playsinline
        ></video>
        <button
          class="video-fs__close"
          type="button"
          aria-label="Exit fullscreen"
          @click="closeFullscreen"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
        <div v-if="fullscreenVideo" class="video-fs__bar">
          <VideoControls :video="fullscreenVideo" @fullscreen="closeFullscreen" />
        </div>
      </div>
    </Teleport>
  </aside>
</template>

<style scoped>
.art-panel {
  position: fixed;
  top: 50%;
  right: clamp(16px, 2.4vw, 36px);
  z-index: 18;
  width: clamp(300px, 25vw, 360px);
  max-height: calc(100dvh - 132px);
  overflow-y: auto;
  padding: 24px 24px 18px;
  border-radius: 24px;
  border: 1px solid rgba(255, 255, 255, 0.62);
  background: linear-gradient(158deg, rgba(252, 247, 240, 0.91), rgba(243, 232, 217, 0.82));
  backdrop-filter: blur(26px) saturate(1.08);
  -webkit-backdrop-filter: blur(26px) saturate(1.08);
  box-shadow:
    0 0 0 1px rgba(60, 48, 36, 0.05),
    0 36px 90px -36px rgba(58, 38, 14, 0.48);
  color: var(--ink);
  scrollbar-width: none;
  transform: translateY(-50%);
}

.art-panel::-webkit-scrollbar {
  display: none;
}

.art-panel__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.art-panel__eyebrow {
  margin: 0;
  font-family: var(--sans);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: #86715a;
  white-space: nowrap;
}

.art-panel__eyebrow span {
  opacity: 0.55;
  font-weight: 600;
}

.icon-btn {
  flex: none;
  display: grid;
  place-items: center;
  width: 35px;
  height: 35px;
  border-radius: 50%;
  border: 1px solid rgba(60, 48, 36, 0.16);
  color: var(--ink);
  background: rgba(255, 252, 246, 0.32);
  transition:
    background 0.25s ease,
    border-color 0.25s ease,
    transform 0.25s var(--ease),
    opacity 0.25s ease;
}

.icon-btn svg {
  width: 15px;
  height: 15px;
  stroke: currentColor;
  stroke-width: 1.5;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.icon-btn:hover:not(:disabled) {
  background: rgba(60, 48, 36, 0.09);
  border-color: rgba(60, 48, 36, 0.3);
}

.icon-btn:active:not(:disabled) {
  transform: scale(0.94);
}

.icon-btn:disabled {
  opacity: 0.26;
}

.art-panel__title {
  margin: 17px 0 9px;
  font-family: var(--serif);
  font-size: clamp(29px, 2.5vw, 36px);
  font-weight: 500;
  line-height: 1.02;
  letter-spacing: -0.01em;
  color: #35291e;
  text-wrap: balance;
}

.art-panel__meta {
  margin: 0;
  font-family: var(--sans);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.16em;
  line-height: 1.65;
  text-transform: uppercase;
  color: #846d54;
}

.art-panel__meta span {
  margin: 0 4px;
  opacity: 0.55;
}

.art-panel__rule {
  height: 1px;
  margin: 16px 0 14px;
  background: linear-gradient(90deg, rgba(60, 48, 36, 0.24), rgba(60, 48, 36, 0));
}

.art-panel__desc {
  margin: 0 0 14px;
  font-family: var(--sans);
  font-size: 13px;
  font-weight: 400;
  line-height: 1.76;
  color: #554637;
}

.art-panel__player {
  margin: 0 0 14px;
}

.video-fs {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: grid;
  place-items: center;
  background: #090705;
  color: #f4e9d7;
}

.video-fs__video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #090705;
}

.video-fs__close {
  position: absolute;
  top: max(18px, env(safe-area-inset-top));
  right: max(18px, env(safe-area-inset-right));
  z-index: 2;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 1px solid rgba(255, 244, 228, 0.28);
  background: rgba(24, 17, 10, 0.62);
  color: #f4e9d7;
  transition: background 0.2s ease, transform 0.2s var(--ease);
}

.video-fs__close:hover {
  background: rgba(24, 17, 10, 0.9);
}

.video-fs__close:active {
  transform: scale(0.94);
}

.video-fs__close svg {
  width: 16px;
  height: 16px;
  stroke: currentColor;
  stroke-width: 1.5;
  fill: none;
  stroke-linecap: round;
}

.video-fs__bar {
  position: absolute;
  left: 50%;
  bottom: max(22px, env(safe-area-inset-bottom));
  z-index: 2;
  width: min(640px, calc(100vw - 32px));
  transform: translateX(-50%);
}

.art-panel__credit {
  margin: 0 0 18px;
  font-family: var(--sans);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.15em;
  line-height: 1.6;
  text-transform: uppercase;
  color: rgba(118, 97, 75, 0.72);
}

.art-panel__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid rgba(60, 48, 36, 0.1);
}

.art-panel__back {
  flex: 1;
  padding: 10px 4px;
  font-family: var(--sans);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: #5c4a38;
  transition: color 0.25s ease;
}

.art-panel__back:hover {
  color: #9a6d38;
}

.panel-enter-active,
.panel-leave-active {
  transition:
    opacity 0.4s ease,
    transform 0.62s var(--ease);
}

.panel-enter-from,
.panel-leave-to {
  opacity: 0;
  transform: translate(30px, -47%);
}

@media (max-width: 900px) {
  .art-panel {
    top: auto;
    bottom: max(12px, env(safe-area-inset-bottom));
    left: 12px;
    right: 12px;
    width: auto;
    max-height: 46dvh;
    padding: 17px 18px 12px;
    border-radius: 22px;
    transform: none;
  }

  .art-panel__title {
    margin: 11px 0 6px;
    font-size: 27px;
  }

  .art-panel__rule {
    margin: 11px 0 10px;
  }

  .art-panel__desc {
    margin-bottom: 10px;
    font-size: 12.5px;
    line-height: 1.65;
  }

  .art-panel__credit {
    margin-bottom: 12px;
  }

  .art-panel__actions {
    padding-top: 10px;
  }

  .panel-enter-from,
  .panel-leave-to {
    opacity: 0;
    transform: translateY(36px);
  }
}
</style>
