import { DurableObject } from 'cloudflare:workers'
import { Buffer } from 'node:buffer'
import { createHmac, randomBytes } from 'node:crypto'
import { buildService, schema } from './service.js'
import { headers, parseAction, sameBrowserSite, subscriptionAllowed } from './privacy.js'
import { check } from './engine.js'

// Workers limits the work per Web Crypto PBKDF2 call. Chain six separate,
// domain-separated derivations. Never send a reusable verifier to the browser.
async function derive(password, salt) {
  let material = Buffer.from(password)
  for (let round = 0; round < 6; round++) {
    const key = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits'])
    material = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        iterations: 100000,
        salt: Buffer.from('ddpoker:v1:' + round + ':' + salt),
      },
      key,
      256,
    )
  }
  return Buffer.from(material)
}

function database(storage) {
  const sql = storage.sql
  for (const query of schema.split(';')) if (query.trim()) sql.exec(query)
  const execute = (query, args) =>
    sql.exec(
      query,
      ...args.map((v) =>
        Buffer.isBuffer(v) ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v,
      ),
    )
  return {
    atomic: (fn) => storage.transactionSync(fn),
    prepare: (query) => ({
      get: (...args) => execute(query, args).toArray()[0],
      all: (...args) => execute(query, args).toArray(),
      run: (...args) => execute(query, args).toArray(),
    }),
  }
}

const json = (value, status = 200, extra = {}) =>
  Response.json(value, { status, headers: { ...headers, ...extra } })
async function payload(request) {
  check(request.headers.get('content-type') === 'application/json', 'JSON required.')
  check(Number(request.headers.get('content-length') || 0) <= 300000, 'Request too large.')
  let total = 0
  const chunks = []
  for await (const part of request.body) {
    total += part.length
    check(total <= 300000, 'Request too large.')
    chunks.push(part)
  }
  return parseAction(Buffer.concat(chunks))
}

// One namespace per community, keeping all its simultaneous tournament
// tables in one transaction. Browser clients cannot choose another namespace.
export class Lounge extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    const db = database(ctx.storage)
    const key =
      db.prepare("SELECT hash FROM keys WHERE id='room-key'").get()?.hash ||
      randomBytes(32).toString('hex')
    db.prepare("INSERT OR IGNORE INTO keys VALUES('room-key',?)").run(key)
    const roomPass = (s, t) =>
      createHmac('sha256', key)
        .update(t + ':' + s)
        .digest()
    this.service = buildService(db, roomPass, (scope) => this.signal(scope), true, env.DD_MODERATOR_ID)
    this.scheduled = null
  }
  signal(scope) {
    for (const peer of this.ctx.getWebSockets()) {
      try {
        const { sid, code } = peer.deserializeAttachment() || {}
        if (scope && !this.service.matchesScope(code, scope)) continue
        if (!this.service.canSubscribe(sid, '')) {
          peer.close(1008, 'Session ended')
          continue
        }
        if (!scope || this.service.canSubscribe(sid, code)) peer.send('update')
      } catch {}
    }
  }
  schedule() {
    const due = this.service.nextAlarm()
    if (!Number.isFinite(due) || due === this.scheduled) return
    this.scheduled = due
    this.ctx.waitUntil(this.ctx.storage.setAlarm(Math.max(Date.now() + 25, due)))
  }
  async alarm() {
    this.scheduled = null
    try {
      this.service.tick()
    } finally {
      this.schedule()
    }
  }
  webSocketMessage(ws, data) {
    if (typeof data !== 'string' || !/^(?:[A-Z0-9]{5}|[A-F0-9]{12}|W[A-F0-9]{24})?$/.test(data))
      return ws.close(1008, 'Invalid subscription')
    const meta = ws.deserializeAttachment()
    if (!subscriptionAllowed(meta)) return ws.close(1008, 'Slow down')
    if (!this.service.canSubscribe(meta.sid, '')) return ws.close(1008, 'Session ended')
    meta.code = data && this.service.canSubscribe(meta.sid, data) ? data : ''
    ws.serializeAttachment(meta)
  }
  webSocketClose(ws, code) {
    ws.close(code === 1000 ? 1000 : 1001)
  }
  async fetch(request) {
    const url = new URL(request.url)
    const scoped = url.hostname === 'ddcompanion.com'
    const req = {
      scoped,
      headers: { cookie: request.headers.get('cookie') || '' },
      socket: { remoteAddress: request.headers.get('CF-Connecting-IP') || 'local' },
    }
    try {
      const { service } = this
      if (request.method === 'GET' && url.pathname === '/stream') {
        service.allowRead(req, 'stream')
        const { u, sid } = service.session(req)
        check(
          request.headers.get('Upgrade')?.toLowerCase() === 'websocket' && u && !u.suspended,
          'Sign in again.',
        )
        const tag = 'account:' + u.id
        if (this.ctx.getWebSockets(tag).length >= 8)
          return json({ error: 'Close another live table tab.' }, 429, { 'Retry-After': '30' })
        const [client, server] = Object.values(new WebSocketPair())
        this.ctx.acceptWebSocket(server, [tag])
        server.serializeAttachment({ sid, code: '' })
        return new Response(null, { status: 101, webSocket: client })
      }
      if (request.method === 'GET' && /^\/pic\/[0-9A-F]{16}$/.test(url.pathname)) {
        service.allowRead(req, 'photo')
        const photo = service.photo(req, url.pathname.slice(5), url.searchParams.get('v'))
        if (!photo) return json({ error: 'Unavailable' }, 404)
        return new Response(photo, { headers: { ...headers, 'Content-Type': 'image/jpeg' } })
      }
      check(request.method === 'POST' && url.pathname === '/api', 'Invalid request.')
      const a = await payload(request)
      const salt = service.prepare(a, req)
      if (salt) req.digest = await derive(a.password, salt)
      const extra = {}
      const data = service.processRequest(a, req, {
        setHeader: (k, v) => {
          extra[k] = v
        },
      })
      this.schedule()
      return json(
        { data, viewer: a.op === 'room' ? service.session(req).u?.id : undefined, now: Date.now() },
        200,
        extra,
      )
    } catch (e) {
      if (e.status === 429)
        return json({ error: e.message }, 429, { 'Retry-After': String(e.retryAfter) })
      if (!e.expected) console.error('Request rejected', e.name)
      return json({ error: e.expected ? e.message : 'Unable to complete request.' }, 400)
    }
  }
}

const base = '/games/DDPoker'
const canonical = 'https://ddcompanion.com' + base
const assets = {
  '/': 'text/html; charset=utf-8',
  '/style.css': 'text/css',
  '/icons.js': 'application/javascript',
  '/equity.js': 'application/javascript',
  '/call.js': 'application/javascript',
  '/app.js': 'application/javascript',
  '/art/gary.gif': 'image/gif',
  '/art/salon.webp': 'image/webp',
  '/art/lounge.png': 'image/png',
  '/art/ddpoker.jpeg': 'image/jpeg',
  '/art/poker.png': 'image/png',
}
async function asset(path, env, ctx) {
  const file = path === '/' ? '/index.html' : path
  const source = 'https://raw.githubusercontent.com/DroHadTo/DDPoker/' + env.REVISION + '/public' + file
  const cache = caches.default
  const key = new Request(source)
  let result = await cache.match(key).catch(() => null)
  if (!result) {
    const response = await fetch(source, {
      cf: { cacheEverything: true, cacheTtl: 86400 },
      redirect: 'manual',
    })
    if (!response.ok) return json({ error: 'Asset temporarily unavailable.' }, 503)
    result = new Response(response.body, { headers: { 'Cache-Control': 'public, max-age=604800' } })
    ctx.waitUntil(cache.put(key, result.clone()).catch(() => {}))
  }
  return new Response(result.body, {
    headers: {
      ...headers,
      'Content-Type': assets[path],
      'Cross-Origin-Resource-Policy': ['/art/poker.png', '/art/ddpoker.jpeg'].includes(path)
        ? 'cross-origin'
        : 'same-origin',
      'Cache-Control': path.startsWith('/art/') ? 'public, max-age=86400' : 'no-cache',
    },
  })
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (url.protocol !== 'https:') return new Response('HTTPS required', { status: 400 })
    const site = url.hostname === 'ddcompanion.com' || url.hostname === 'www.ddcompanion.com'
    if (!site) {
      // Legacy links keep working. Only the canonical site serves authenticated traffic.
      if (['GET', 'HEAD'].includes(request.method) && url.pathname === '/')
        return Response.redirect(canonical, 302)
      return json({ error: 'Not found' }, 404)
    }
    const invite = url.pathname.match(/^\/games\/ddpoker(?:\/([a-z0-9]{5}))?\/?$/i)
    if (invite && (invite[1] || url.pathname.startsWith('/games/ddpoker'))) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: canonical + (invite[1] ? '#t/' + invite[1].toUpperCase() : ''),
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        },
      })
    }
    if (url.pathname !== base && !url.pathname.startsWith(base + '/'))
      return json({ error: 'Not found' }, 404)
    if (url.hostname !== 'ddcompanion.com' || url.pathname === base + '/') {
      const tail = url.pathname === base + '/' ? '' : url.pathname.slice(base.length)
      return Response.redirect(canonical + tail + url.search, 307)
    }
    url.pathname = url.pathname.slice(base.length) || '/'
    if ((request.method === 'GET' || request.method === 'HEAD') && Object.hasOwn(assets, url.pathname))
      return asset(url.pathname, env, ctx).catch(() =>
        json({ error: 'Delivery unavailable. Retry in a moment.' }, 503),
      )
    if (!['/api', '/stream'].includes(url.pathname) && !/^\/pic\/[0-9A-F]{16}$/.test(url.pathname))
      return json({ error: 'Not found' }, 404)
    if (!sameBrowserSite(request.headers.get('Sec-Fetch-Site')))
      return json({ error: 'Invalid origin.' }, 403)
    if (url.pathname === '/stream' || request.method === 'POST') {
      if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid origin.' }, 403)
    }
    if (url.pathname === '/api') {
      if (request.method !== 'POST') return json({ error: 'POST required.' }, 405, { Allow: 'POST' })
      if (request.headers.get('Content-Type') !== 'application/json')
        return json({ error: 'JSON required.' }, 415)
      if (Number(request.headers.get('Content-Length') || 0) > 300000)
        return json({ error: 'Request too large.' }, 413)
    } else if (request.method !== 'GET') return json({ error: 'GET required.' }, 405, { Allow: 'GET' })
    const lounge = env.LOUNGE.getByName('community:' + env.COMMUNITY)
    const inner = new Request(url, request)
    // Never forward main-site or Studio cookies to the poker service.
    const prefix = '__Secure-ddpoker='
    const cookie = (request.headers.get('cookie') || '')
      .split(';')
      .map((x) => x.trim())
      .filter((x) => x.startsWith(prefix))
    inner.headers.set('Cookie', cookie.length === 1 ? cookie[0] : '')
    return lounge.fetch(inner)
  },
}
