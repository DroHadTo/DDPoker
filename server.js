import { createServer } from 'node:http'
import { scryptSync } from 'node:crypto'
import { readFileSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { buildService, schema } from './service.js'
import { headers, parseAction, sameBrowserSite } from './privacy.js'
import { check } from './engine.js'

const dir = process.env.DD_DATA || fileURLToPath(new URL('./data/', import.meta.url))
mkdirSync(dir, { recursive: true })
const db = new DatabaseSync(dir + '/ddpoker.sqlite')
db.exec('PRAGMA journal_mode=WAL;' + schema)
db.atomic = (fn) => {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
const listeners = new Map()
function signal() {
  for (const [res, peer] of listeners) {
    if (!canSubscribe(peer.sid, '')) res.end()
    else if (!res.writableNeedDrain) res.write('data: update\n\n')
  }
}
function respond(res, obj, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(obj))
}
const { session, photo, prepare, processRequest, tick, allowRead, canSubscribe } = buildService(
  db,
  (s, t) => scryptSync(s, t, 32),
  signal,
  !!process.env.DD_SECURE,
  process.env.DD_MODERATOR_ID,
)
setInterval(() => {
  try {
    tick()
  } catch (e) {
    console.error(e)
  }
}, 300).unref()

const publicFiles = new Map(
  [
    'index.html',
    'icons.js',
    'app.js',
    'call.js',
    'equity.js',
    'style.css',
    'art/ddpoker.jpeg',
    'art/poker.png',
    'art/salon.webp',
    'art/gary.gif',
    'art/lounge.png',
  ].map((k) => ['/' + k, k]),
)
const types = {
  png: 'image/png',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  html: 'text/html; charset=utf-8',
  css: 'text/css',
  js: 'text/javascript; charset=utf-8',
}
const cache = new Map()
const server = createServer(async (req, res) => {
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
  try {
    if (
      req.method === 'POST' ||
      req.url.split('?')[0].endsWith('/stream') ||
      req.url.includes('/pic/')
    ) {
      const origin = (process.env.DD_SECURE ? 'https://' : 'http://') + req.headers.host
      if (
        !sameBrowserSite(req.headers['sec-fetch-site']) ||
        (req.headers.origin && req.headers.origin !== origin) ||
        (process.env.DD_SECURE && req.method === 'POST' && !req.headers.origin)
      )
        return respond(res, { error: 'Invalid origin.' }, 403)
    }
    const rawPath = req.url.split('?')[0]
    const invite = rawPath.match(/^\/games\/ddpoker(?:\/([a-z0-9]{5}))?\/?$/i)
    if (invite && (invite[1] || rawPath.startsWith('/games/ddpoker'))) {
      res.writeHead(302, {
        Location: '/games/DDPoker' + (invite[1] ? '#t/' + invite[1].toUpperCase() : ''),
        'Cache-Control': 'no-store',
      })
      return res.end()
    }
    const path = rawPath.replace(/^\/games\/DDPoker(?=\/|$)/, '') || '/'
    if (req.method === 'GET') {
      if (path === '/stream') {
        allowRead(req, 'stream')
        const { u, sid } = session(req)
        check(u && !u.suspended, 'Sign in again.')
        if ([...listeners.values()].filter((x) => x.id === u.id).length >= 8)
          return respond(res, { error: 'Close another live table tab.' }, 429)
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'X-Accel-Buffering': 'no',
        })
        res.write(': ready\n\n')
        listeners.set(res, { sid, id: u.id })
        const keep = setInterval(() => {
          if (!canSubscribe(sid, '')) res.end()
          else if (!res.writableNeedDrain) res.write(': ping\n\n')
        }, 12000)
        res.on('close', () => {
          listeners.delete(res)
          clearInterval(keep)
        })
        return
      }
      if (/^\/pic\/[0-9A-F]{16}$/.test(path) && session(req).u) {
        allowRead(req, 'photo')
        const pic = photo(req, path.slice(5), new URL(req.url, 'http://localhost').searchParams.get('v'))
        if (pic) {
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' })
          return res.end(pic)
        }
      }
      const file = path === '/' ? 'index.html' : publicFiles.get(path)
      if (!file) return respond(res, { error: 'Not found' }, 404)
      const type = file.split('.').pop()
      const data = cache.get(file) || readFileSync(new URL('public/' + file, import.meta.url))
      if (['png', 'webp', 'gif'].includes(type)) cache.set(file, data)
      res.writeHead(200, {
        'Content-Type': types[type],
        'Cache-Control': cache.has(file) ? 'public, max-age=86400' : 'no-cache',
      })
      return res.end(data)
    }
    check(
      req.method === 'POST' && path === '/api' && req.headers['content-type'] === 'application/json',
      'Invalid request.',
    )
    check(Number(req.headers['content-length'] || 0) <= 300000, 'Request too large.')
    const chunks = []
    let total = 0
    for await (const part of req) {
      total += part.length
      check(total <= 300000, 'Request too large.')
      chunks.push(part)
    }
    const a = parseAction(Buffer.concat(chunks))
    prepare(a, req)
    const data = processRequest(a, req, res)
    respond(res, { data, viewer: a.op === 'room' ? session(req).u?.id : undefined, now: Date.now() })
  } catch (e) {
    if (e.status === 429) {
      res.setHeader('Retry-After', String(e.retryAfter))
      return respond(res, { error: e.message }, 429)
    }
    if (!e.expected) console.error('Request failed', e.name)
    respond(res, { error: e.expected ? e.message : 'Unable to complete request.' }, 400)
  }
})
server.headersTimeout = 10000
server.requestTimeout = 20000
server.maxHeadersCount = 80
const port = Number(process.env.PORT || 4173)
server.listen(port, process.env.HOST || '127.0.0.1', () =>
  console.log('DDPoker running at http://' + server.address().address + ':' + server.address().port),
)
