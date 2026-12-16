<script setup>
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue'

const props = defineProps({
  maxFiles: { type: Number, default: 8 },
  maxSizeMB: { type: Number, default: 18 },
})

const emit = defineEmits(['close', 'add'])

const files = ref([])
const error = ref('')
const isDragging = ref(false)
const inputEl = ref(null)
const dropzoneEl = ref(null)
const cardEl = ref(null)
const maxBytes = props.maxSizeMB * 1024 * 1024
let uid = 0

function shortName(name) {
  return name.length > 26 ? `${name.slice(0, 23)}…` : name
}

function cleanName(name) {
  return name.replace(/\.[^.]+$/, '')
}

function openPicker() {
  inputEl.value?.click()
}

function onInputChange(event) {
  addFiles(event.target.files)
  event.target.value = ''
}

function addFiles(list) {
  const incoming = Array.from(list || [])
  if (!incoming.length) return
  const errors = []
  for (const file of incoming) {
    if (files.value.length >= props.maxFiles) {
      errors.push(`Only ${props.maxFiles} works can be hung at a time.`)
      break
    }
    const isImage = file.type.startsWith('image/')
    const isVideo = file.type.startsWith('video/')
    if (!isImage && !isVideo) {
      errors.push(`“${shortName(file.name)}” is not an image or video file.`)
      continue
    }
    if (file.size > maxBytes) {
      errors.push(`“${shortName(file.name)}” is larger than ${props.maxSizeMB} MB.`)
      continue
    }
    const duplicate = files.value.some(
      (entry) =>
        entry.file.name === file.name &&
        entry.file.size === file.size &&
        entry.file.lastModified === file.lastModified,
    )
    if (duplicate) continue
    uid += 1
    files.value.push({
      id: `pick-${uid}`,
      file,
      url: URL.createObjectURL(file),
      name: file.name,
      isVideo,
    })
  }
  error.value = errors.join(' ')
}

function removeFile(id) {
  const index = files.value.findIndex((entry) => entry.id === id)
  if (index < 0) return
  URL.revokeObjectURL(files.value[index].url)
  files.value.splice(index, 1)
  error.value = ''
}

function onDrop(event) {
  isDragging.value = false
  addFiles(event.dataTransfer?.files)
}

function submit() {
  if (!files.value.length) return
  emit(
    'add',
    files.value.map((entry) => entry.file),
  )
}

function onCardKeydown(event) {
  if (event.key !== 'Tab' || !cardEl.value) return
  const focusable = Array.from(
    cardEl.value.querySelectorAll('button:not([disabled]), [tabindex="0"]'),
  ).filter((el) => el.offsetParent !== null)
  if (!focusable.length) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  nextTick(() => dropzoneEl.value?.focus())
})

onBeforeUnmount(() => {
  files.value.forEach((entry) => URL.revokeObjectURL(entry.url))
})
</script>

<template>
  <div class="upload-overlay" @keydown.esc.stop="emit('close')">
    <div class="upload-backdrop" aria-hidden="true" @click="emit('close')"></div>

    <section
      ref="cardEl"
      class="upload-card"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-title"
      aria-describedby="upload-desc"
      @keydown="onCardKeydown"
    >
      <header class="upload-head">
        <div>
          <p class="upload-eyebrow">Add to the collection</p>
          <h2 id="upload-title" class="upload-title">Hang your own <em>work</em></h2>
        </div>
        <button class="dialog-close" type="button" aria-label="Close upload dialog" @click="emit('close')">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </header>

      <p id="upload-desc" class="upload-desc">
        Choose a few photographs or short films and we’ll frame them in honey oak, print a label,
        and find them a place on the wall beside you.
      </p>

      <input
        ref="inputEl"
        class="sr-only"
        type="file"
        accept="image/*,video/*"
        multiple
        tabindex="-1"
        aria-hidden="true"
        @change="onInputChange"
      />

      <div
        ref="dropzoneEl"
        class="dropzone"
        :class="{ 'is-dragging': isDragging }"
        role="button"
        tabindex="0"
        aria-label="Add photographs or videos: drop files here, or press Enter to browse your files"
        @click="openPicker"
        @keydown.enter.prevent="openPicker"
        @keydown.space.prevent="openPicker"
        @dragover.prevent="isDragging = true"
        @dragleave.prevent="isDragging = false"
        @drop.prevent="onDrop"
      >
        <span class="dropzone-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <rect x="3.5" y="4.5" width="17" height="15" rx="2.2" />
            <circle cx="9" cy="10" r="1.4" />
            <path d="m4.8 16.6 4.1-4 3.1 2.9 2.6-2.4 4.9 4.3" />
          </svg>
        </span>
        <p class="dropzone-title">
          {{ isDragging ? 'Let them go — we have them' : 'Drop photographs or videos here' }}
        </p>
        <p class="dropzone-sub">or <span>browse your files</span> · JPG, PNG, WebP, MP4, WebM</p>
      </div>

      <p v-if="error" class="upload-error" role="alert">{{ error }}</p>

      <div v-if="files.length" class="previews" aria-label="Selected photographs">
        <div v-for="entry in files" :key="entry.id" class="preview">
          <video
            v-if="entry.isVideo"
            :src="entry.url"
            muted
            loop
            playsinline
            autoplay
            aria-hidden="true"
          ></video>
          <img v-else :src="entry.url" :alt="entry.name" />
          <button
            class="preview-remove"
            type="button"
            :aria-label="`Remove ${entry.name}`"
            @click.stop="removeFile(entry.id)"
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
            </svg>
          </button>
          <span class="preview-name">{{ cleanName(entry.name) }}</span>
        </div>
      </div>

      <footer class="upload-foot">
        <p class="upload-count">
          {{
            files.length
              ? `${files.length} ${files.length === 1 ? 'work' : 'works'} ready to hang`
              : 'Nothing selected yet'
          }}
        </p>
        <div class="upload-actions">
          <button class="btn-ghost" type="button" @click="emit('close')">Cancel</button>
          <button class="btn-primary" type="button" :disabled="!files.length" @click="submit">
            Hang {{ files.length || '' }} {{ files.length === 1 ? 'work' : 'works' }}
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.upload-overlay {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: grid;
  place-items: center;
  padding: 20px;
}

.upload-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(44, 33, 20, 0.36);
  backdrop-filter: blur(9px) saturate(0.95);
  -webkit-backdrop-filter: blur(9px) saturate(0.95);
}

.upload-card {
  position: relative;
  z-index: 1;
  width: min(590px, 100%);
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  padding: clamp(22px, 3vw, 34px);
  border-radius: 26px;
  border: 1px solid rgba(255, 255, 255, 0.72);
  background: linear-gradient(164deg, #fbf6ee 0%, #f4e8d7 58%, #efdfc8 100%);
  box-shadow:
    0 0 0 1px rgba(60, 48, 36, 0.06),
    0 46px 130px -34px rgba(34, 21, 7, 0.6);
  color: var(--ink);
  scrollbar-width: thin;
  scrollbar-color: rgba(92, 70, 46, 0.3) transparent;
}

.upload-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.upload-eyebrow {
  margin: 2px 0 12px;
  font-family: var(--sans);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: #8b7055;
}

.upload-title {
  margin: 0;
  font-family: var(--serif);
  font-size: clamp(33px, 4vw, 44px);
  font-weight: 500;
  line-height: 0.98;
  letter-spacing: -0.012em;
  color: #35291e;
}

.upload-title em {
  font-weight: 400;
  font-style: italic;
  color: #98703e;
}

.dialog-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-top: 2px;
  border-radius: 50%;
  border: 1px solid rgba(60, 48, 36, 0.17);
  color: var(--ink);
  transition:
    background 0.25s ease,
    border-color 0.25s ease,
    transform 0.25s var(--ease);
}

.dialog-close svg {
  width: 15px;
  height: 15px;
  stroke: currentColor;
  stroke-width: 1.5;
  fill: none;
  stroke-linecap: round;
}

.dialog-close:hover {
  background: rgba(60, 48, 36, 0.08);
  border-color: rgba(60, 48, 36, 0.32);
}

.dialog-close:active {
  transform: scale(0.94);
}

.upload-desc {
  margin: 16px 0 0;
  max-width: 455px;
  font-family: var(--sans);
  font-size: 13px;
  font-weight: 400;
  line-height: 1.68;
  color: #62503e;
}

.dropzone {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 174px;
  margin-top: 22px;
  padding: 24px;
  border-radius: 18px;
  border: 1px dashed rgba(86, 64, 40, 0.34);
  background: rgba(255, 252, 246, 0.44);
  text-align: center;
  cursor: pointer;
  transition:
    background 0.3s ease,
    border-color 0.3s ease,
    transform 0.35s var(--ease);
}

.dropzone > * {
  pointer-events: none;
}

.dropzone:hover {
  background: rgba(255, 252, 246, 0.7);
  border-color: rgba(86, 64, 40, 0.56);
}

.dropzone.is-dragging {
  background: rgba(243, 230, 209, 0.92);
  border-color: #98703e;
  border-style: solid;
  transform: scale(1.008);
}

.dropzone-icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  margin-bottom: 14px;
  border-radius: 50%;
  border: 1px solid rgba(60, 48, 36, 0.2);
  background: rgba(255, 252, 246, 0.5);
  color: #6c5742;
  transition: transform 0.4s var(--ease), background 0.3s ease;
}

.dropzone:hover .dropzone-icon,
.dropzone.is-dragging .dropzone-icon {
  transform: translateY(-2px);
  background: rgba(255, 252, 246, 0.9);
}

.dropzone-icon svg {
  width: 22px;
  height: 22px;
  stroke: currentColor;
  stroke-width: 1.25;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.dropzone-title {
  margin: 0 0 7px;
  font-family: var(--serif);
  font-size: 25px;
  font-weight: 500;
  line-height: 1.1;
  color: #3a2e22;
}

.dropzone-sub {
  margin: 0;
  font-family: var(--sans);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.11em;
  text-transform: uppercase;
  color: #8b7761;
}

.dropzone-sub span {
  color: #8a5f2e;
  border-bottom: 1px solid rgba(138, 95, 46, 0.4);
  padding-bottom: 1px;
}

.upload-error {
  margin: 12px 0 0;
  padding: 9px 13px;
  border-radius: 10px;
  border: 1px solid rgba(154, 74, 47, 0.18);
  background: rgba(154, 74, 47, 0.08);
  font-family: var(--sans);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.55;
  color: #924630;
}

.previews {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 10px;
  max-height: 222px;
  margin-top: 18px;
  padding: 2px 2px 2px 0;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(92, 70, 46, 0.3) transparent;
}

.preview {
  position: relative;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 10px;
  background: #e5d5be;
  box-shadow: inset 0 0 0 1px rgba(60, 48, 36, 0.08);
}

.preview img,
.preview video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.preview::after {
  content: '';
  position: absolute;
  inset: auto 0 0 0;
  height: 54%;
  background: linear-gradient(180deg, rgba(30, 22, 14, 0), rgba(30, 22, 14, 0.68));
  pointer-events: none;
}

.preview-name {
  position: absolute;
  left: 7px;
  right: 7px;
  bottom: 6px;
  z-index: 1;
  overflow: hidden;
  font-family: var(--sans);
  font-size: 7.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: #f8f0e4;
}

.preview-remove {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 23px;
  height: 23px;
  border-radius: 50%;
  background: rgba(34, 25, 16, 0.68);
  color: #f8f0e4;
  opacity: 0;
  transition:
    opacity 0.2s ease,
    background 0.2s ease,
    transform 0.2s ease;
}

.preview:hover .preview-remove,
.preview:focus-within .preview-remove {
  opacity: 1;
}

.preview-remove:hover {
  background: rgba(34, 25, 16, 0.92);
  transform: scale(1.08);
}

.preview-remove svg {
  width: 10px;
  height: 10px;
  stroke: currentColor;
  stroke-width: 1.8;
  fill: none;
  stroke-linecap: round;
}

.upload-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-top: 22px;
}

.upload-count {
  margin: 0;
  font-family: var(--sans);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: #86705a;
}

.upload-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.btn-ghost {
  padding: 12px 16px;
  border-radius: 999px;
  font-family: var(--sans);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: #64513e;
  transition: color 0.25s ease, background 0.25s ease;
}

.btn-ghost:hover {
  color: var(--ink);
  background: rgba(60, 48, 36, 0.06);
}

.btn-primary {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  height: 44px;
  padding: 0 21px;
  border-radius: 999px;
  background: #33281d;
  color: #f8f0e4;
  font-family: var(--sans);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  white-space: nowrap;
  box-shadow: 0 16px 32px -16px rgba(44, 32, 20, 0.65);
  transition:
    background 0.25s ease,
    transform 0.3s var(--ease),
    opacity 0.25s ease,
    box-shadow 0.25s ease;
}

.btn-primary svg {
  width: 14px;
  height: 14px;
  stroke: currentColor;
  stroke-width: 1.5;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.3s var(--ease);
}

.btn-primary:hover:not(:disabled) {
  background: #483727;
  transform: translateY(-1px);
}

.btn-primary:hover:not(:disabled) svg {
  transform: translateX(2px);
}

.btn-primary:active:not(:disabled) {
  transform: translateY(0);
}

.btn-primary:disabled {
  opacity: 0.34;
  box-shadow: none;
}

.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.38s ease;
}

.modal-enter-active .upload-card,
.modal-leave-active .upload-card {
  transition:
    transform 0.58s var(--ease),
    opacity 0.38s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-from .upload-card,
.modal-leave-to .upload-card {
  opacity: 0;
  transform: translateY(22px) scale(0.975);
}

@media (hover: none) {
  .preview-remove {
    opacity: 1;
  }
}

@media (max-width: 560px) {
  .upload-overlay {
    padding: 12px;
  }

  .upload-card {
    padding: 20px 18px 16px;
    border-radius: 22px;
  }

  .dropzone {
    min-height: 150px;
    padding: 18px 14px;
    margin-top: 16px;
  }

  .upload-foot {
    margin-top: 16px;
  }

  .upload-actions {
    width: 100%;
  }

  .btn-ghost {
    flex: 1;
  }

  .btn-primary {
    flex: 1.35;
    justify-content: center;
  }
}
</style>
