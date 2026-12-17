import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, setup } from './support.js'
import { dealHash, deck, STREET_MS, RESULT_MS, SHOWDOWN_MS } from '../engine.js'
import { GRACE } from '../hosting.js'

const options = { ...setup, tourney: true, size: 3, field: 14, clock: 300, bank: 0 }
function table(t, config = {}) {
  const f = fixture()
  let now = 1800000000000
  t.mock.method(Date, 'now', () => now)
  const host = f.client('Organizer')
  const { code } = host.send('create', { ...options, ...config })
  const join = (name) => {
    const p = f.client(name)
    p.send('join', { code, stack: config.stack || options.stack })
    return p
  }
  return { ...f, code, host, join, advance: (ms) => (now += ms), read: (p) => p.send('room', { code }) }
}

test('Co-host scope, seat approvals, revocation and protected tournament state', (t) => {
  const { client, host, join, code, read } = table(t, { approval: true })
  const b = join('Assistant')
  const c = join('OtherPlayer')
  const d = client('Viewer')
  const other = d.send('create', options)
  const id = b.me.id
  assert.throws(() => host.send('cohost', { code, id }))
  host.send('approve', { code, id })
  host.send('cohost', { code, id })
  assert.equal(read(b).pending.length, 1)
  assert.throws(() => b.send('deal', { code: other.code }))
  assert.throws(() => b.send('transfer', { code, id: c.me.id }))
  assert.throws(() => host.send('transfer', { code, id: d.me.id }))
  b.send('approve', { code, id: c.me.id })
  host.send('uncohost', { code, id })
  assert.throws(() => b.send('deal', { code }))
  host.send('cohost', { code, id })
  host.send('cohost', { code, id: c.me.id })
  assert.deepEqual(read(c).hosting.coHosts, [id, c.me.id])
  b.send('deal', { code })
  b.send('pause', { code, paused: true })
  assert.throws(() => c.send('pause', { code, paused: true }))
  c.send('pause', { code, paused: false })
  assert.equal(read(d).hosting, undefined)
  for (const p of [host, b, c]) {
    const room = read(p)
    assert.ok(room.hosting.staff)
    assert.equal(room.hand.players.filter((x) => x.cards[0]).length, 1)
    assert.doesNotMatch(JSON.stringify(room), /"(?:deck|joined|seen|bio|password|salt|hash)":/)
    for (const op of ['stack', 'configure', 'close', 'deal', 'kick', 'bot', 'refill', 'leave', 'result'])
      assert.throws(() => p.send(op, { code, id, amount: 200 }))
  }
  assert.equal(read(d).hasAccess, false)
  assert.equal(read(host).event.round, 1)
})

test('14 players, two tables, manual transfer mid-hand and a single authorized host', (t) => {
  const { host, code, join, read, restart } = table(t, { size: 10 })
  const players = Array.from({ length: 13 }, (_, i) => join('Guest' + i))
  const first = host.send('deal', { code })
  assert.deepEqual(first.event.sizes, [7, 7])
  const remote = players.find((p) =>
    first.event.entries.some((q) => q.id === p.me.id && q.table !== first.event.table),
  )
  const id = remote.me.id
  const before = read(remote).hand
  host.send('cohost', { code, id })
  host.send('transfer', { code, id })
  restart()
  assert.equal(read(host).host, id)
  assert.deepEqual(read(remote).hosting.coHosts, [])
  assert.deepEqual(read(remote).hand, before)
  assert.throws(() => host.send('transfer', { code, id: players[1].me.id }))
  assert.throws(() => host.send('pause', { code }))
  remote.send('pause', { code, paused: true })
  for (const p of players) {
    assert.equal(read(p).host, id)
    assert.match(read(p).hosting.change.message, /now the host/)
  }
})

test('Knocked-out host can spectate, pause and transfer after a merge without seeing live hands', (t) => {
  const { host, code, join, read, tick, advance, restart, db } = table(t, { stack: 10 })
  const players = [host, join('Bob'), join('Cara'), join('Dale')]
  host.send('deal', { code })
  // Pin both two-player deals in the isolated test database so the host always loses.
  const r = JSON.parse(
    db.prepare("SELECT body FROM entities WHERE kind='rooms' AND id=?").get(code).body,
  )
  for (const t of r.tables) {
    const h = t.hand
    const loser = h.players.find((p) => p.id === host.me.id) || h.players[0]
    loser.cards = ['2C', '7S']
    h.players.find((p) => p !== loser).cards = ['AH', 'AD']
    const board = ['AS', 'KS', '9H', '3D', '8C']
    const used = [...board, ...h.players.flatMap((p) => p.cards)]
    h.deck = board.concat(deck.filter((card) => !used.includes(card)))
    t.dealHash = dealHash(h)
  }
  db.prepare("UPDATE entities SET body=? WHERE kind='rooms' AND id=?").run(JSON.stringify(r), code)
  restart()
  for (const { hand: h } of r.tables) {
    const actor = players.find((p) => p.me.id === h.players[h.actor].id)
    actor.send('act', { code, turn: h.turn, number: h.number, type: 'call' })
  }
  for (let i = 0; i < 3; i++) {
    advance(STREET_MS + 1)
    tick()
  }
  assert.equal(read(host).event.merge, true)
  // The round break waits for the longest result window of any table.
  advance(SHOWDOWN_MS + 5001)
  tick()
  const out = read(host)
  assert.ok(out.event.eliminated && out.hosting.staff)
  assert.equal(out.event.tables, 1)
  assert.equal(out.hand.done, false)
  assert.ok(out.hand.players.every((p) => p.cards.every((card) => !card)))
  assert.throws(() =>
    host.send('act', { code, turn: out.hand.turn, number: out.hand.number, type: 'fold' }),
  )
  host.send('pause', { code, paused: true })
  const id = out.event.entries[0].id
  host.send('cohost', { code, id })
  host.send('transfer', { code, id })
  assert.equal(read(host).hosting.staff, false)
  players.find((p) => p.me.id === id).send('pause', { code, paused: false })
})

test('A paused event survives restart and hands over to a connected co-host after exactly 90 seconds', (t) => {
  const { host, code, join, read, advance, next, tick, restart } = table(t)
  const a = join('FirstPlayer')
  advance(500)
  const b = join('CoHost')
  host.send('cohost', { code, id: b.me.id })
  host.send('deal', { code })
  host.send('pause', { code, paused: true })
  const expected = Date.now() + GRACE
  for (let i = 0; i < 4; i++) {
    advance(20000)
    read(a)
    read(b)
  }
  restart()
  assert.equal(next(), expected)
  advance(9999)
  tick()
  assert.equal(read(a).host, host.me.id)
  assert.equal(read(a).hosting.takeoverAt, expected)
  advance(1)
  tick()
  assert.equal(read(host).host, b.me.id)
  assert.ok(read(b).paused)
  assert.throws(() => host.send('pause', { code }))
  assert.match(read(a).hosting.change.message, /disconnect/)
  b.send('pause', { code, paused: false })
  assert.equal(read(a).paused, false)
})

test('Room check-in cancels handoff, a different room cannot, logged-out co-host is skipped', (t) => {
  const { host, code, join, read, advance, tick, restart } = table(t)
  const a = join('Longest')
  advance(2)
  const b = join('Second')
  const c = join('Backup')
  host.send('cohost', { code, id: c.me.id })
  const other = host.send('create', options)
  advance(80000)
  read(a)
  advance(9999)
  read(host)
  read(b)
  restart()
  advance(1)
  tick()
  assert.equal(read(a).host, host.me.id)
  for (let i = 0; i < 4; i++) {
    advance(20000)
    read(a)
    read(b)
    read(c)
  }
  c.send('logout')
  host.send('room', { code: other.code })
  advance(9999)
  tick()
  assert.equal(read(b).host, a.me.id)
  assert.equal(host.send('room', { code: other.code }).host, host.me.id)
})

test('No one is promoted from the gallery or an empty room, and check-ins clean up on close', (t) => {
  const { host, code, join, client, read, advance, next, tick, db } = table(t, { observe: true })
  const a = join('Returning')
  const spectator = client('Spectator')
  assert.throws(() => spectator.send('observe', { code }), /unavailable/)
  const bot = host.send('bot', { code }).seats.find((p) => p.bot)
  assert.throws(() => host.send('cohost', { code, id: bot.id }))
  assert.throws(() => host.send('transfer', { code, id: spectator.me.id }))
  advance(GRACE + 1)
  tick()
  assert.equal(read(spectator).host, host.me.id)
  assert.equal(next(), Infinity)
  assert.equal(read(a).host, a.me.id)
  a.send('close', { code })
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM attendance').get().n, 0)
})

test('The DDCompanion session is secure, path-scoped and distinct from legacy cookies', () => {
  const { client } = fixture()
  const a = client('DDCompanion', true)
  assert.match(
    a.req.lastCookie,
    /^__Secure-ddpoker=.*HttpOnly; SameSite=Strict; Path=\/games\/DDPoker; .*Secure$/,
  )
  const auth = a.req.headers.cookie
  a.req.headers.cookie = auth.replace('__Secure-ddpoker', '__Host-ddsession')
  assert.equal(a.send('home').me, null)
  a.req.headers.cookie = 'other=ignore; ' + auth
  assert.equal(a.send('home').me.id, a.me.id)
  a.send('logout')
  assert.match(a.req.lastCookie, /Path=\/games\/DDPoker;.*Max-Age=0; Secure/)
})
