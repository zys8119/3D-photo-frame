<script setup>
import { ref, watch, onBeforeUnmount } from 'vue'

const props = defineProps({
  video: { type: Object, required: true },
})
const emit = defineEmits(['fullscreen'])

const playing = ref(false)
const duration = ref(0)
const currentTime = ref(0)
const muted = ref(true)
const volume = ref(1)
const rate = ref(1)
const RATES = [1, 1.5, 2]

let bound = null
let removeListeners = null

function sync(el) {
  if (!el) return
  playing.value = !el.paused
  duration.value = Number.isFinite(el.duration) ? el.duration : 0
  currentTime.value = el.currentTime || 0
  muted.value = el.muted || el.volume === 0
  volume.value = el.muted ? 0 : el.volume
  rate.value = el.playbackRate || 1
}

function unbind() {
  if (removeListeners) removeListeners()
  removeListeners = null
  bound = null
}

function bind(el) {
  unbind()
  if (!el) return
  bound = el
  const onPlay = () => {
    playing.value = true
  }
  const onPause = () => {
    playing.value = false
  }
  const onTime = () => {
    currentTime.value = el.currentTime || 0
  }
  const onDuration = () => {
    duration.value = Number.isFinite(el.duration) ? el.duration : 0
  }
  const onVolume = () => {
    muted.value = el.muted || el.volume === 0
    volume.value = el.muted ? 0 : el.volume
  }
  const onRate = () => {
    rate.value = el.playbackRate || 1
  }
  el.addEventListener('play', onPlay)
  el.addEventListener('playing', onPlay)
  el.addEventListener('pause', onPause)
  el.addEventListener('ended', onPause)
  el.addEventListener('timeupdate', onTime)
  el.addEventListener('seeked', onTime)
  el.addEventListener('durationchange', onDuration)
  el.addEventListener('loadedmetadata', onDuration)
  el.addEventListener('volumechange', onVolume)
  el.addEventListener('ratechange', onRate)
  removeListeners = () => {
    el.removeEventListener('play', onPlay)
    el.removeEventListener('playing', onPlay)
    el.removeEventListener('pause', onPause)
    el.removeEventListener('ended', onPause)
    el.removeEventListener('timeupdate', onTime)
    el.removeEventListener('seeked', onTime)
    el.removeEventListener('durationchange', onDuration)
    el.removeEventListener('loadedmetadata', onDuration)
    el.removeEventListener('volumechange', onVolume)
    el.removeEventListener('ratechange', onRate)
  }
  sync(el)
}

watch(() => props.video, (el) => bind(el), { immediate: true })
onBeforeUnmount(unbind)

function togglePlay() {
  const el = bound
  if (!el) return
  if (el.paused) el.play().catch(() => {})
  else el.pause()
}

function onSeek(event) {
  const el = bound
  if (!el) return
  const time = Number(event.target.value)
  if (!Number.isFinite(time)) return
  el.currentTime = time
  currentTime.value = time
}

function skip(delta) {
  const el = bound
  if (!el) return
  const max = Number.isFinite(el.duration) ? el.duration : el.currentTime + delta
  el.currentTime = Math.min(Math.max(el.currentTime + delta, 0), max)
}

function toggleMute() {
  const el = bound
  if (!el) return
  if (el.muted || el.volume === 0) {
    el.muted = false
    if (el.volume === 0) el.volume = 0.6
  } else {
    el.muted = true
  }
  sync(el)
}

function onVolume(event) {
  const el = bound
  if (!el) return
  const value = Number(event.target.value)
  el.volume = value
  el.muted = value === 0
  sync(el)
}

function cycleRate() {
  const el = bound
  if (!el) return
  const index = RATES.indexOf(el.playbackRate)
  const next = RATES[(index + 1) % RATES.length] ?? 1
  el.playbackRate = next
  rate.value = next
}

function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) return '0:00'
  const total = Math.floor(value)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
  return `${minutes}:${seconds}`
}
</script>

<template>
  <div class="vctrl">
    <div class="vctrl__row">
      <button
        class="vctrl-btn"
        type="button"
        :aria-label="playing ? 'Pause video' : 'Play video'"
        @click="togglePlay"
      >
        <svg v-if="playing" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M7 5v10M13 5v10" />
        </svg>
        <svg v-else class="is-fill" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M7 5.2v9.6L14.5 10z" />
        </svg>
      </button>
      <input
        class="vctrl-range vctrl-range--progress"
        type="range"
        min="0"
        :max="duration || 0"
        step="0.1"
        :value="currentTime"
        aria-label="Video progress"
        @input="onSeek"
      />
      <span class="vctrl-time">{{ formatTime(currentTime) }} <i>/</i> {{ formatTime(duration) }}</span>
    </div>

    <div class="vctrl__row vctrl__row--bottom">
      <button
        class="vctrl-btn"
        type="button"
        :aria-label="muted ? 'Unmute video' : 'Mute video'"
        @click="toggleMute"
      >
        <svg v-if="muted" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M4 8v4h3l4 3V5L7 8z" />
          <path d="m13.5 8 3 4M16.5 8l-3 4" />
        </svg>
        <svg v-else viewBox="0 0 20 20" aria-hidden="true">
          <path d="M4 8v4h3l4 3V5L7 8z" />
          <path d="M13 7.2a4 4 0 0 1 0 5.6M15 5.2a7 7 0 0 1 0 9.6" />
        </svg>
      </button>
      <input
        class="vctrl-range vctrl-range--volume"
        type="range"
        min="0"
        max="1"
        step="0.02"
        :value="muted ? 0 : volume"
        aria-label="Video volume"
        @input="onVolume"
      />
      <span class="vctrl-spacer" aria-hidden="true"></span>
      <button class="vctrl-chip" type="button" aria-label="Rewind 10 seconds" @click="skip(-10)">
        −10s
      </button>
      <button class="vctrl-chip" type="button" aria-label="Fast forward 10 seconds" @click="skip(10)">
        +10s
      </button>
      <button
        class="vctrl-chip"
        type="button"
        :aria-label="`Playback speed ${rate} times`"
        @click="cycleRate"
      >
        {{ rate }}×
      </button>
      <button class="vctrl-btn" type="button" aria-label="Fullscreen video" @click="emit('fullscreen')">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M4 7.5V4h3.5M16 7.5V4h-3.5M4 12.5V16h3.5M16 12.5V16h-3.5" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.vctrl {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 11px 13px 10px;
  border-radius: 14px;
  background: linear-gradient(160deg, #34291d, #241b12);
  color: #f4e9d7;
  box-shadow: 0 16px 30px -22px rgba(30, 18, 6, 0.7);
}

.vctrl__row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.vctrl__row--bottom {
  gap: 6px;
}

.vctrl-btn {
  flex: none;
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  border-radius: 50%;
  color: inherit;
  background: rgba(255, 244, 228, 0.08);
  transition: background 0.2s ease, transform 0.2s var(--ease);
}

.vctrl-btn:hover {
  background: rgba(255, 244, 228, 0.18);
}

.vctrl-btn:active {
  transform: scale(0.92);
}

.vctrl-btn svg {
  width: 14px;
  height: 14px;
  stroke: currentColor;
  stroke-width: 1.5;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.vctrl-btn svg.is-fill {
  fill: currentColor;
  stroke: none;
}

.vctrl-range {
  -webkit-appearance: none;
  appearance: none;
  height: 3px;
  margin: 0;
  border-radius: 999px;
  background: rgba(255, 244, 228, 0.22);
  accent-color: #e2b273;
  cursor: pointer;
}

.vctrl-range--progress {
  flex: 1;
  min-width: 0;
}

.vctrl-range--volume {
  flex: none;
  width: 46px;
}

.vctrl-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #f0cf9e;
  border: 0;
  box-shadow: 0 0 0 1px rgba(36, 27, 18, 0.4);
}

.vctrl-range::-moz-range-thumb {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #f0cf9e;
  border: 0;
}

.vctrl-range:focus-visible {
  outline: 2px solid rgba(240, 207, 158, 0.7);
  outline-offset: 4px;
}

.vctrl-time {
  flex: none;
  font-family: var(--sans);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: rgba(244, 233, 215, 0.86);
}

.vctrl-time i {
  font-style: normal;
  margin: 0 1px;
  opacity: 0.45;
}

.vctrl-spacer {
  flex: 1;
}

.vctrl-chip {
  flex: none;
  height: 24px;
  padding: 0 7px;
  border-radius: 999px;
  background: rgba(255, 244, 228, 0.08);
  font-family: var(--sans);
  font-size: 8.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  white-space: nowrap;
  color: inherit;
  transition: background 0.2s ease;
}

.vctrl-chip:hover {
  background: rgba(255, 244, 228, 0.18);
}
</style>
