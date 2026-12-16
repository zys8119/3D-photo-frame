const EXIF_DATE_RE = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/
const MP4_EPOCH_OFFSET = 2082844800 // seconds between 1904-01-01 and 1970-01-01
const MIN_VALID = Date.UTC(1980, 0, 1)

function parseExifDateString(value) {
  if (!value) return null
  const match = EXIF_DATE_RE.exec(value.trim())
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  )
  const time = date.getTime()
  if (!Number.isFinite(time) || date.getFullYear() < 1980) return null
  return date
}

function readAscii(view, start, end) {
  let result = ''
  const limit = Math.min(end, view.byteLength)
  for (let i = start; i < limit; i += 1) {
    const code = view.getUint8(i)
    if (code === 0) break
    result += String.fromCharCode(code)
  }
  return result
}

function parseTiff(view, tiffStart, segmentEnd) {
  if (tiffStart + 8 > segmentEnd) return null
  const byteOrder = view.getUint16(tiffStart)
  let little
  if (byteOrder === 0x4949) little = true
  else if (byteOrder === 0x4d4d) little = false
  else return null

  const u16 = (offset) => {
    if (tiffStart + offset + 2 > segmentEnd) return 0
    return view.getUint16(tiffStart + offset, little)
  }
  const u32 = (offset) => {
    if (tiffStart + offset + 4 > segmentEnd) return 0
    return view.getUint32(tiffStart + offset, little)
  }
  if (u16(2) !== 42) return null

  const readIfd = (dirOffset) => {
    const tags = {}
    if (!dirOffset) return tags
    const count = u16(dirOffset)
    if (!count || count > 512) return tags
    for (let i = 0; i < count; i += 1) {
      const entry = dirOffset + 2 + i * 12
      if (tiffStart + entry + 12 > segmentEnd) break
      const tag = u16(entry)
      const type = u16(entry + 2)
      const num = u32(entry + 4)
      if (type === 2) {
        const valueOffset = num > 4 ? u32(entry + 8) : entry + 8
        const maxBytes = Math.min(num, 64)
        tags[tag] = readAscii(view, tiffStart + valueOffset, tiffStart + valueOffset + maxBytes)
      } else if (type === 4 || type === 13) {
        tags[tag] = u32(entry + 8)
      }
    }
    return tags
  }

  const ifd0 = readIfd(u32(4))
  const exifIfd = ifd0[0x8769] ? readIfd(ifd0[0x8769]) : {}
  const candidates = [
    exifIfd[0x9003], // DateTimeOriginal — the shutter moment
    exifIfd[0x9004], // DateTimeDigitized
    ifd0[0x0132], // DateTime (file change time, last resort)
  ]
  for (const raw of candidates) {
    const date = parseExifDateString(raw)
    if (date) return date
  }
  return null
}

/** Read DateTimeOriginal from a JPEG's EXIF APP1 segment. */
export function parseJpegExif(buffer) {
  const view = new DataView(buffer)
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null
  let offset = 2
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break
    const marker = view.getUint8(offset + 1)
    if (marker === 0xda || marker === 0xd9) break
    const length = view.getUint16(offset + 2)
    if (length < 2) break
    if (marker === 0xe1 && length >= 8 && offset + 2 + length <= view.byteLength) {
      const start = offset + 4
      if (view.getUint32(start) === 0x45786966 && view.getUint16(start + 4) === 0) {
        const date = parseTiff(view, start + 6, offset + 2 + length)
        if (date) return date
      }
    }
    offset += 2 + length
  }
  return null
}

/** Read the movie header creation time from an MP4 / MOV file. */
export function parseMp4CreationTime(buffer) {
  const view = new DataView(buffer)
  const limit = view.byteLength - 8
  for (let i = 0; i <= limit; i += 1) {
    if (
      view.getUint8(i) === 0x6d &&
      view.getUint8(i + 1) === 0x76 &&
      view.getUint8(i + 2) === 0x68 &&
      view.getUint8(i + 3) === 0x64
    ) {
      const version = view.getUint8(i + 4)
      let seconds = 0
      if (version === 1 && i + 20 <= view.byteLength) {
        const hi = view.getUint32(i + 8)
        const lo = view.getUint32(i + 12)
        seconds = hi * 4294967296 + lo
      } else if (i + 12 <= view.byteLength) {
        seconds = view.getUint32(i + 8)
      }
      if (!seconds) continue
      const time = (seconds - MP4_EPOCH_OFFSET) * 1000
      if (Number.isFinite(time) && time > MIN_VALID && time < Date.now() + 86400000) {
        return new Date(time)
      }
    }
  }
  return null
}

/**
 * Resolve the real capture time of a user-selected file:
 * EXIF DateTimeOriginal → MP4 creation time → file modified time → now.
 */
export async function readCaptureTime(file) {
  if (!file) return new Date()
  const type = (file.type || '').toLowerCase()
  const name = (file.name || '').toLowerCase()
  const isImage = type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(name)
  const isJpeg = type === 'image/jpeg' || type === 'image/jpg' || /\.jpe?g$/i.test(name)
  const isVideo = type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(name)

  try {
    if (isJpeg || isVideo || isImage) {
      const head = await file.slice(0, 1024 * 1024).arrayBuffer()
      if (isJpeg) {
        const exifDate = parseJpegExif(head)
        if (exifDate) return exifDate
      }
      if (isVideo) {
        const movieDate = parseMp4CreationTime(head)
        if (movieDate) return movieDate
      }
    }
  } catch {
    /* malformed metadata — fall through to the file timestamp */
  }

  const modified = Number(file.lastModified)
  if (Number.isFinite(modified) && modified > MIN_VALID && modified <= Date.now() + 86400000) {
    return new Date(modified)
  }
  return new Date()
}
