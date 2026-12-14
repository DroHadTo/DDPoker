import { Buffer } from 'node:buffer'
import { check } from './engine.js'

export const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), payment=(), microphone=(self), camera=(self)',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self' wss://ddcompanion.com wss://ddpoker.drohadto-hosting.workers.dev; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  'Cache-Control': 'no-store',
}
export function allow(map, ip, category) {
  const now = Date.now()
  const key = category + ip
  if (map.size > 5000) for (const [k, x] of map) if (x.until <= now) map.delete(k)
  const item = map.get(key)
  const count = !item || item.until <= now ? { until: now + 60000, n: 0 } : item
  map.set(key, count)
  check(
    ++count.n <= { auth: 30, join: 60, discovery: 24, board: 120, message: 45, request: 1800 }[category],
    'Try again in one minute.',
  )
}
// Canvas output varies by browser. Keep only decoding segments and scan
// data. Strip optional EXIF, ICC, XMP, thumbnail and comment blocks.
export function cleanJpeg(b) {
  const reject = () => check(false, 'Choose a valid photo under 5 MB.')
  if (b.length < 30 || b.length > 190000 || b.readUInt16BE(0) !== 0xffd8) reject()
  const pieces = [b.subarray(0, 2)]
  let frame = false,
    scan = false
  for (let i = 2; i + 1 < b.length; ) {
    const start = i
    if (b[i++] !== 255) reject()
    const marker = b[i++]
    if (marker === 0xd9) {
      if (!scan || i !== b.length) reject()
      return Buffer.concat([...pieces, b.subarray(start, i)])
    }
    if (i + 2 > b.length) reject()
    const n = b.readUInt16BE(i)
    if (n < 2 || i + n > b.length) reject()
    if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)) {
      i += n
      continue
    }
    if (marker === 0xc0 || marker === 0xc2) {
      if (frame || n < 8 || b.readUInt16BE(i + 3) !== 256 || b.readUInt16BE(i + 5) !== 256) reject()
      frame = true
    } else if (marker === 0xda) {
      if (!frame) reject()
      scan = true
    } else if (![0xc4, 0xdb, 0xdd].includes(marker)) reject()
    i += n
    if (marker === 0xda) {
      while (i + 1 < b.length) {
        if (b[i] !== 255) {
          i++
          continue
        }
        if (b[i + 1] === 0 || (b[i + 1] >= 208 && b[i + 1] <= 215)) {
          i += 2
          continue
        }
        break
      }
    }
    pieces.push(b.subarray(start, i))
  }
  reject()
}
