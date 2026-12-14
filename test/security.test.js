import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, setup } from './support.js'
import { allow, headers, parseAction, sameBrowserSite, subscriptionAllowed } from '../privacy.js'

test('Sign-in cooldown persists across restarts and does not lock an active game or recovery', (t) => {
  const f = fixture()
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const player = f.client('HealthyAccount', true)
  const { code } = player.send('create', setup)
  const account = player.me.id
  const login = { name: player.me.name, password: player.password }
  // Seed the counter one short of its limit, avoiding a loop of sign-in attempts.
  f.db.prepare('INSERT INTO auth_windows VALUES(?,?,?,?)').run(account, 'login', 11, now + 60000)
  assert.throws(() => player.send('login', { ...login, password: 'incorrect' }), /Check your username/)
  f.restart()
  assert.throws(
    () => player.send('login', login),
    (e) => e.status === 429 && e.retryAfter === 60,
  )
  assert.ok(player.send('room', { code }).hasAccess)
  assert.ok(player.send('recovery', { password: player.password }).key)
  now += 60001
  assert.equal(player.send('login', login).me.id, account)
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM auth_windows WHERE id=?').get(account).n, 0)
})

test('There are at most twelve active logins, only one unambiguous cookie and revocable devices', () => {
  const f = fixture()
  const user = f.client('ReturningPlayer', true)
  const first = user.req.headers.cookie
  const login = { name: user.me.name, password: user.password }
  for (let i = 0; i < 12; i++) user.send('login', login)
  const last = user.req.headers.cookie
  assert.equal(f.db.prepare('SELECT count(*) as n FROM sessions WHERE id=?').get(user.me.id).n, 12)
  user.req.headers.cookie = first
  assert.equal(user.send('home').me, null)
  user.req.headers.cookie = first + '; ' + last
  assert.equal(user.send('home').me, null)
  user.req.headers.cookie = last
  user.send('sessions')
  assert.equal(f.db.prepare('SELECT count(*) as n FROM sessions WHERE id=?').get(user.me.id).n, 1)
  assert.equal(user.send('home').me.id, user.me.id)
  user.send('logout')
  user.req.headers.cookie = last
  assert.equal(user.send('home').me, null)
})

test('WebSocket budgets renew, and watching or sending messages cannot spend a turn budget', () => {
  const meta = { sid: 'unit-test', changes: 59, until: 500 }
  assert.ok(subscriptionAllowed(meta, 300))
  assert.equal(subscriptionAllowed(meta, 400), false)
  assert.ok(subscriptionAllowed(meta, 500))
  assert.equal(subscriptionAllowed({}, 100), false)
  const attempts = new Map()
  for (let i = 0; i < 45; i++) allow(attempts, 'player', 'message')
  assert.throws(
    () => allow(attempts, 'player', 'message'),
    (e) => e.status === 429 && e.retryAfter > 0,
  )
  allow(attempts, 'player', 'action')
  allow(attempts, 'player', 'watch')
  allow(attempts, 'friend', 'message')
})

test('Requests have byte and type limits, with separate budgets for photos and call signalling', () => {
  const encode = (a) => Buffer.from(JSON.stringify(a))
  assert.equal(parseAction(encode({ op: 'home' })).op, 'home')
  assert.throws(() => parseAction(Buffer.from('invalid')), /Invalid JSON/)
  assert.throws(() => parseAction(encode({ op: ['home'] })), /Invalid action/)
  assert.throws(() => parseAction(encode({ op: 'chat', msg: '💬'.repeat(5000) })), /too large/)
  assert.equal(parseAction(encode({ op: 'profile', pic: 'x'.repeat(245000) })).op, 'profile')
  assert.equal(parseAction(encode({ op: 'signal', packet: 'x'.repeat(48000) })).op, 'signal')
  assert.throws(() => parseAction(encode({ op: 'signal', packet: 'x'.repeat(61000) })), /too large/)
  assert.throws(() => parseAction(Buffer.alloc(300001)), /too large/)
})

test('Browser policy permits the game worker while private records stay same-origin and uncached', () => {
  assert.ok(sameBrowserSite('same-origin'))
  assert.ok(!sameBrowserSite('cross-site'))
  assert.ok(!sameBrowserSite('same-site'))
  assert.equal(headers['Cache-Control'], 'no-store')
  assert.equal(headers['X-Frame-Options'], 'DENY')
  const policy = headers['Content-Security-Policy']
  for (const directive of [
    "default-src 'none'",
    "worker-src 'self'",
    "script-src 'self'",
    "script-src-attr 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ])
    assert.ok(policy.split('; ').includes(directive))
  assert.doesNotMatch(policy, /unsafe-eval|workers\.dev/)
})
