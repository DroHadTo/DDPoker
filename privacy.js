import { Buffer } from 'node:buffer'
import { check } from './engine.js'

export const headers = {
  'X-Frame-Options': 'DENY',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy':
    'geolocation=(), payment=(), usb=(), display-capture=(), microphone=(self), camera=(self)',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; script-src-attr 'none'; worker-src 'self'; media-src 'self' blob:; connect-src 'self' wss://ddcompanion.com; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  'Cache-Control': 'no-store',
}
// Count work before doing password derivation or issuing database writes.
// Each category has a separate budget so a chat burst can't consume a player's turn.
const budgets = Object.freeze({
  auth: 30,
  confirm: 60,
  join: 100,
  discovery: 24,
  sharedDiscovery: 120,
  board: 120,
  message: 45,
  request: 3600,
  social: 30,
  setup: 40,
  account: 12,
  watch: 180,
  action: 180,
  history: 60,
  stream: 90,
  signal: 240,
  photo: 600,
})
export function limited(retryMs) {
  throw Object.assign(new Error('Try again in one minute.'), {
    expected: true,
    status: 429,
    retryAfter: Math.max(1, Math.ceil(retryMs / 1000)),
  })
}
export function allow(map, identity, category) {
  const now = Date.now()
  const key = category + ':' + identity
  let count = map.get(key)
  if (!count || count.until <= now) {
    // Expiries follow insertion order. Keep a hard bound even with many short-lived clients.
    map.delete(key)
    while (map.size) {
      const first = map.entries().next().value
      if (first[1].until > now && map.size < 12000) break
      map.delete(first[0])
    }
    count = { until: now + 60000, n: 0 }
    map.set(key, count)
  }
  if (++count.n > budgets[category]) limited(count.until - now)
}
export function subscriptionAllowed(meta, now = Date.now()) {
  if (!meta || !meta.sid) return false
  if (!meta.until || meta.until <= now) {
    meta.until = now + 60000
    meta.changes = 0
  }
  return ++meta.changes <= 60
}

export function parseAction(bytes) {
  check(bytes.length <= 300000, 'Request too large.')
  let a
  try {
    a = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    check(false, 'Invalid JSON.')
  }
  check(
    a && !Array.isArray(a) && typeof a.op === 'string' && /^[a-zA-Z]{1,32}$/.test(a.op),
    'Invalid action.',
  )
  const limit = ['profile', 'register'].includes(a.op) ? 300000 : a.op === 'signal' ? 60000 : 16384
  check(bytes.length <= limit && Object.keys(a).length <= 48, 'Request too large.')
  return a
}
export function sameBrowserSite(site) {
  return !site || site === 'same-origin'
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
