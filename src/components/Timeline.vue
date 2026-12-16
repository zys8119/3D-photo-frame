<script setup>
import { computed, ref } from 'vue'

const props = defineProps({
  works: { type: Array, required: true },
  wallS: { type: Number, default: 0 },
  period: { type: Number, default: 1 },
  focusedId: { type: String, default: null },
})

const emit = defineEmits(['select'])

const PAD = 8

function timeOf(work) {
  if (Number.isFinite(work.capturedAt)) return work.capturedAt
  const parsed = typeof work.date === 'string' ? Date.parse(work.date) : NaN
  return Number.isFinite(parsed) ? parsed : Date.now()
}

const timeline = computed(() => {
  const entries = props.works
    .map((work) => ({ work, t: timeOf(work) }))
    .sort((a, b) => a.t - b.t)
  if (!entries.length) return null
  let min = entries[0].t
  let max = entries[entries.length - 1].t
  const flat = max - min < 1000
  if (flat) {
    min -= 1
    max += 1
  }
  const span = max - min
  const yOf = (t) => (flat ? 50 : PAD + ((t - min) / span) * (100 - PAD * 2))
  const markers = entries.map((entry) => ({ ...entry, y: yOf(entry.t) }))

  const startYear = new Date(min).getFullYear()
  const endYear = new Date(max).getFullYear()
  const yearTicks = []
  for (let year = startYear; year <= endYear; year += 1) {
    const jan = new Date(year, 0, 1).getTime()
    if (jan >= min && jan <= max) {
      yearTicks.push({ label: String(year), y: yOf(jan) })
    } else if (year === startYear) {
      yearTicks.push({ label: String(year), y: PAD })
    }
  }
  if (!yearTicks.length) yearTicks.push({ label: String(startYear), y: PAD })

  return { min, max, flat, yOf, markers, yearTicks }
})

const markers = computed(() => timeline.value?.markers ?? [])
const yearTicks = computed(() => timeline.value?.yearTicks ?? [])

const head = computed(() => {
  const plan = timeline.value
  if (!plan) return { y: 50, t: Date.now() }
  const order = props.works
    .filter((work) => Number.isFinite(work.s))
    .map((work) => ({ work, s: work.s, t: timeOf(work), y: plan.yOf(timeOf(work)) }))
    .sort((a, b) => a.s - b.s)
  if (!order.length) return { y: 50, t: plan.min }

  const s = props.wallS
  if (s <= order[0].s) return { y: order[0].y, t: order[0].t }
  const last = order[order.length - 1]
  if (s >= last.s) return { y: last.y, t: last.t }

  for (let i = 0; i < order.length - 1; i += 1) {
    const a = order[i]
    const b = order[i + 1]
    if (s >= a.s && s <= b.s) {
      const span = b.s - a.s || 1
      const frac = Math.min(Math.max((s - a.s) / span, 0), 1)
      return {
        y: a.y + (b.y - a.y) * frac,
        t: a.t + (b.t - a.t) * frac,
      }
    }
  }
  return { y: last.y, t: last.t }
})

const currentId = computed(() => {
  if (!props.works.length) return null
  let best = null
  let bestDist = Infinity
  for (const work of props.works) {
    if (!Number.isFinite(work.s)) continue
    const dist = Math.abs(work.s - props.wallS)
    if (dist < bestDist) {
      bestDist = dist
      best = work
    }
  }
  return best?.id ?? null
})

const nowLabel = computed(() => {
  const date = new Date(head.value.t)
  if (Number.isNaN(date.getTime())) return ''
  return date
    .toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    .toUpperCase()
})

const hovered = ref(null)

function onRailClick(event) {
  const list = markers.value
  if (!list.length) return
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.height) return
  const ratio = ((event.clientY - rect.top) / rect.height) * 100
  let closest = list[0]
  let bestDist = Infinity
  for (const marker of list) {
    const dist = Math.abs(marker.y - ratio)
    if (dist < bestDist) {
      bestDist = dist
      closest = marker
    }
  }
  emit('select', closest.work)
}
</script>

<template>
  <aside class="timeline" aria-label="Time travel timeline">
    <header class="timeline__head">
      <span class="timeline__kicker">Time travel</span>
      <span class="timeline__now" aria-live="off">{{ nowLabel }}</span>
    </header>

    <div class="timeline__rail" @click="onRailClick">
      <span class="timeline__line" aria-hidden="true"></span>
      <span class="timeline__aura" :style="{ top: `${head.y}%` }" aria-hidden="true"></span>
      <span class="timeline__comet" :style="{ top: `${head.y}%` }" aria-hidden="true">
        <i></i>
      </span>

      <div
        v-for="tick in yearTicks"
        :key="tick.label"
        class="timeline__year"
        :style="{ top: `${tick.y}%` }"
        aria-hidden="true"
      >
        <i></i>
        <span>{{ tick.label }}</span>
      </div>

      <button
        v-for="marker in markers"
        :key="marker.work.id"
        class="timeline__node"
        :class="{
          'is-current': marker.work.id === currentId,
          'is-active': marker.work.id === focusedId,
        }"
        :style="{ top: `${marker.y}%` }"
        type="button"
        :aria-label="`Time travel to ${marker.work.title}, ${marker.work.date}`"
        @click.stop="emit('select', marker.work)"
        @mouseenter="hovered = marker.work.id"
        @mouseleave="hovered = null"
        @focus="hovered = marker.work.id"
        @blur="hovered = null"
      >
        <span class="timeline__dot" aria-hidden="true"></span>
        <span
          v-if="hovered === marker.work.id"
          class="timeline__tip"
          role="tooltip"
        >
          <b>{{ marker.work.title }}</b>
          <em>{{ marker.work.date }}</em>
        </span>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.timeline {
  position: absolute;
  top: 50%;
  right: clamp(14px, 2.2vw, 32px);
  z-index: 17;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 122px;
  padding: 15px 14px 18px;
  border-radius: 22px;
  border: 1px solid rgba(255, 246, 232, 0.2);
  background:
    radial-gradient(120% 60% at 80% 0%, rgba(240, 190, 120, 0.18), transparent 62%),
    linear-gradient(178deg, rgba(50, 38, 25, 0.82), rgba(28, 21, 13, 0.9));
  backdrop-filter: blur(20px) saturate(1.1);
  -webkit-backdrop-filter: blur(20px) saturate(1.1);
  box-shadow:
    0 0 0 1px rgba(30, 20, 9, 0.24),
    0 30px 64px -30px rgba(28, 17, 6, 0.72),
    inset 0 1px 0 rgba(255, 240, 214, 0.16);
  color: #f4e9d7;
  transform: translateY(-50%);
  transition:
    opacity 0.45s ease,
    transform 0.55s var(--ease);
}

.timeline__head {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(244, 233, 215, 0.12);
}

.timeline__kicker {
  font-family: var(--sans);
  font-size: 7.5px;
  font-weight: 700;
  letter-spacing: 0.24em;
  text-transform: uppercase;
  color: rgba(244, 233, 215, 0.52);
}

.timeline__now {
  font-family: var(--serif);
  font-size: 17px;
  font-style: italic;
  font-weight: 500;
  line-height: 1;
  letter-spacing: 0.03em;
  color: #f0cf9e;
  font-variant-numeric: tabular-nums;
}

.timeline__rail {
  position: relative;
  height: clamp(210px, 40vh, 360px);
  margin-left: 2px;
  cursor: pointer;
}

.timeline__line {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 7px;
  width: 1px;
  background: linear-gradient(
    180deg,
    rgba(240, 207, 158, 0.08),
    rgba(240, 207, 158, 0.55) 22%,
    rgba(240, 207, 158, 0.55) 78%,
    rgba(240, 207, 158, 0.08)
  );
  box-shadow: 0 0 12px rgba(226, 178, 115, 0.3);
}

.timeline__aura {
  position: absolute;
  left: 7px;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(240, 185, 110, 0.34), rgba(240, 185, 110, 0) 68%);
  transform: translate(-50%, -50%);
  pointer-events: none;
  transition: top 0.22s linear;
  animation: timeline-breathe 3.4s ease-in-out infinite;
}

.timeline__comet {
  position: absolute;
  left: 7px;
  z-index: 2;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  background: radial-gradient(circle at 40% 38%, #fff2d9, #f0b46c 68%, rgba(196, 124, 52, 0.6));
  box-shadow:
    0 0 10px 2px rgba(255, 198, 124, 0.85),
    0 0 26px 6px rgba(240, 160, 80, 0.42);
  pointer-events: none;
  transition: top 0.22s linear;
}

.timeline__comet i {
  position: absolute;
  left: 50%;
  bottom: 100%;
  width: 2px;
  height: 28px;
  border-radius: 999px;
  transform: translateX(-50%);
  background: linear-gradient(180deg, rgba(240, 190, 120, 0), rgba(255, 216, 162, 0.6));
  filter: blur(0.4px);
}

.timeline__year {
  position: absolute;
  left: 7px;
  right: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  transform: translateY(-50%);
  pointer-events: none;
}

.timeline__year i {
  flex: none;
  width: 6px;
  height: 1px;
  background: rgba(244, 233, 215, 0.4);
}

.timeline__year span {
  font-family: var(--sans);
  font-size: 7.5px;
  font-weight: 700;
  letter-spacing: 0.18em;
  font-variant-numeric: tabular-nums;
  color: rgba(244, 233, 215, 0.46);
}

.timeline__node {
  position: absolute;
  left: 0;
  z-index: 3;
  display: grid;
  place-items: center;
  width: 15px;
  height: 22px;
  transform: translateY(-50%);
  border-radius: 50%;
  color: inherit;
}

.timeline__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  border: 1px solid rgba(240, 207, 158, 0.68);
  background: rgba(244, 233, 215, 0.34);
  transition:
    transform 0.25s var(--ease),
    background 0.25s ease,
    box-shadow 0.25s ease,
    border-color 0.25s ease;
}

.timeline__node:hover .timeline__dot,
.timeline__node:focus-visible .timeline__dot {
  transform: scale(1.45);
  background: #f0cf9e;
  border-color: #ffe6bf;
  box-shadow: 0 0 10px rgba(240, 190, 120, 0.75);
}

.timeline__node.is-current .timeline__dot {
  background: #e2b273;
  border-color: #f7d9a8;
}

.timeline__node.is-active .timeline__dot {
  transform: scale(1.5);
  background: #ffd89b;
  border-color: #fff2d9;
  box-shadow: 0 0 14px rgba(255, 200, 130, 0.92);
}

.timeline__node:focus-visible {
  outline: 2px solid rgba(240, 207, 158, 0.85);
  outline-offset: 2px;
}

.timeline__tip {
  position: absolute;
  top: 50%;
  right: calc(100% + 12px);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: max-content;
  padding: 7px 11px;
  border-radius: 11px;
  border: 1px solid rgba(255, 240, 214, 0.14);
  background: rgba(26, 19, 11, 0.94);
  box-shadow: 0 14px 30px -14px rgba(15, 9, 3, 0.8);
  color: #f4e9d7;
  pointer-events: none;
  transform: translateY(-50%) translateX(4px);
  animation: timeline-tip 0.2s var(--ease) forwards;
  transition: transform 0.2s var(--ease);
}

.timeline__tip b {
  max-width: 190px;
  overflow: hidden;
  font-family: var(--serif);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.15;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #fdf3e3;
}

.timeline__tip em {
  font-family: var(--sans);
  font-size: 7.5px;
  font-style: normal;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: #e2b273;
}

@keyframes timeline-breathe {
  0%,
  100% {
    opacity: 0.65;
    transform: translate(-50%, -50%) scale(0.9);
  }
  50% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.12);
  }
}

@keyframes timeline-tip {
  from {
    opacity: 0;
    transform: translateY(-50%) translateX(4px);
  }
  to {
    opacity: 1;
    transform: translateY(-50%) translateX(0);
  }
}

@media (max-width: 900px) {
  .timeline {
    right: 10px;
    width: 96px;
    padding: 11px 10px 14px;
    border-radius: 18px;
    gap: 9px;
  }

  .timeline__now {
    font-size: 14px;
  }

  .timeline__rail {
    height: clamp(160px, 30vh, 250px);
  }

  .timeline__tip {
    display: none;
  }
}

@media (max-width: 560px) {
  .timeline {
    top: 46%;
    width: 78px;
    padding: 10px 8px 12px;
  }

  .timeline__kicker {
    display: none;
  }

  .timeline__head {
    padding-bottom: 7px;
  }

  .timeline__now {
    font-size: 12px;
  }

  .timeline__year span {
    font-size: 6.5px;
    letter-spacing: 0.1em;
  }
}
</style>
