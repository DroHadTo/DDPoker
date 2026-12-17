import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, setup } from './support.js'
import { STREET_MS, RESULT_MS, SHOWDOWN_MS, levelAt } from '../engine.js'

const schedule = [
  { sb: 5, bb: 10, minutes: 2 },
  { sb: 10, bb: 20, minutes: 2 },
  { sb: 25, bb: 50, hands: 4 },
  { sb: 50, bb: 100, ante: 10 },
]
// The server normalises every level to the same shape.
const normalised = schedule.map((l) => ({ ante: 0, hands: 0, minutes: 0, ...l }))

function table(t, extra = {}) {
  const f = fixture()
  let now = 1_800_000_000_000
  t.mock.method(Date, 'now', () => now)
  const host = f.client('ScheduleHost')
  const { code } = host.send('create', { ...setup, ...extra })
  const guest = f.client('ScheduleGuest')
  guest.send('join', { code, stack: setup.stack, pos: 1 })
  return { ...f, code, host, guest, advance: (ms) => (now += ms) }
}

test('A host can set a full custom schedule and every level is validated', (t) => {
  const f = table(t)
  const { host, code } = f
  const bad = [
    [{ sb: 10, bb: 5, minutes: 5 }], // big blind below small blind
    [
      { sb: 5, bb: 10, minutes: 5 },
      { sb: 5, bb: 10, minutes: 0, hands: 0 },
      { sb: 10, bb: 20 },
    ], // unbounded mid level
    [{ sb: -1, bb: 10, minutes: 5 }],
    [{ sb: 5, bb: 0, minutes: 5 }],
    [{ sb: 5, bb: 10, minutes: -2 }],
    [{ sb: 5, bb: 10, hands: -1 }],
    [{ sb: 5, bb: 10, minutes: 5.5 }],
    'not a list',
    Array.from({ length: 41 }, () => ({ sb: 5, bb: 10, minutes: 5 })),
  ]
  for (const list of bad)
    assert.throws(() => host.send('configure', { code, ...base(), schedule: list }), /Level|levels|blind/)
  // The final level may repeat forever, which is how a freezeout ends on its last blinds.
  assert.doesNotThrow(() =>
    host.send('configure', {
      code,
      ...base(),
      schedule: [{ sb: 5, bb: 10, minutes: 5 }, { sb: 10, bb: 20 }],
    }),
  )
  const room = host.send('configure', { code, ...base(), schedule })
  assert.deepEqual(room.cfg.schedule, normalised)
  // The first level seeds the live table.
  assert.equal(room.cfg.sb, 5)
  assert.equal(room.cfg.bb, 10)
  const again = host.send('room', { code })
  assert.deepEqual(again.cfg.schedule, normalised)
})

function base() {
  return { sb: 5, bb: 10, clock: 30, auto: true, approval: true }
}

test('A ring game follows the schedule level by level and shows the next level', (t) => {
  const f = table(t, { schedule })
  const { host, code, advance } = f
  let room = host.send('room', { code })
  assert.equal(room.blinds.level, 0)
  assert.equal(room.blinds.sb, 5)
  assert.equal(room.blinds.next.bb, 20)
  assert.equal(room.blinds.levels, 4)
  // The level clock starts at the first deal.
  host.send('deal', { code })
  room = host.send('room', { code })
  assert.equal(room.hand.bb, 10)
  assert.ok(room.blinds.left > 100_000)
  const finish = () => {
    let view = host.send('room', { code })
    while (!view.hand.done) {
      const who = view.hand.players[view.hand.actor].id === f.host.me.id ? host : f.guest
      who.send('act', { code, type: 'fold', turn: view.hand.turn, number: view.hand.number })
      view = host.send('room', { code })
    }
    advance(RESULT_MS + 1)
  }
  finish()
  // Two minutes pass; the level only moves when the next hand is dealt.
  advance(120_001)
  host.send('deal', { code })
  room = host.send('room', { code })
  assert.equal(room.hand.bb, 20)
  assert.equal(room.hand.level, 1)
  assert.equal(room.blinds.level, 1)
  assert.equal(room.blinds.next.bb, 50)
})

test('A hands-per-level schedule advances exactly on the configured deal', (t) => {
  const f = table(t, {
    schedule: [
      { sb: 5, bb: 10, hands: 2 },
      { sb: 20, bb: 40, hands: 2 },
      { sb: 50, bb: 100 },
    ],
  })
  const { host, code, advance } = f
  const finish = () => {
    let room = host.send('room', { code })
    while (!room.hand.done) {
      const who = room.hand.players[room.hand.actor].id === f.host.me.id ? host : f.guest
      who.send('act', { code, type: 'fold', turn: room.hand.turn, number: room.hand.number })
      room = host.send('room', { code })
    }
    advance(RESULT_MS + 1)
  }
  host.send('deal', { code })
  assert.equal(host.send('room', { code }).hand.bb, 10)
  finish()
  host.send('deal', { code })
  assert.equal(host.send('room', { code }).hand.bb, 10, 'still level one on the second hand')
  finish()
  host.send('deal', { code })
  assert.equal(host.send('room', { code }).hand.bb, 40, 'level two on the third hand')
  finish()
  host.send('deal', { code })
  assert.equal(host.send('room', { code }).hand.bb, 40)
  finish()
  host.send('deal', { code })
  assert.equal(host.send('room', { code }).hand.bb, 100)
})

test('The level clock freezes while the table is paused', (t) => {
  const f = table(t, { schedule })
  const { host, code, advance } = f
  host.send('deal', { code })
  advance(60_000)
  host.send('pause', { code, paused: true })
  const frozen = host.send('room', { code }).blinds.left
  advance(60_000)
  const still = host.send('room', { code })
  assert.equal(still.blinds.left, frozen)
  assert.equal(still.blinds.level, 0)
  host.send('pause', { code, paused: false })
  advance(60_001)
  const after = host.send('room', { code })
  assert.ok(after.blinds.left < frozen)
})

test('Showdown hold is configurable and the result window outlasts a fold win', (t) => {
  const f = table(t, { hold: 45 })
  const { host, code } = f
  const { hand } = host.send('deal', { code })
  const guest = f.guest
  const actor = hand.players[hand.actor].id === f.host.me.id ? host : guest
  actor.send('act', { code, type: 'fold', turn: hand.turn, number: hand.number })
  const done = host.send('room', { code })
  assert.equal(done.hand.showUntil - done.hand.end, 45_000)
  assert.ok(done.waitUntil >= done.hand.end)
  assert.ok(done.hand.showUntil - done.hand.end > RESULT_MS - 1)
})

test('Revealing a hand at showdown keeps private cards private for others', (t) => {
  const f = table(t, { schedule })
  const { host, guest, code } = f
  const { hand } = host.send('deal', { code })
  // Everyone calls to the river so a showdown happens.
  let room = host.send('room', { code })
  while (!room.hand.done) {
    const actor = room.hand.players[room.hand.actor].id
    const who = actor === f.host.me.id ? host : guest
    who.send('act', { code, type: 'call', turn: room.hand.turn, number: room.hand.number })
    room = host.send('room', { code })
  }
  const hidden = room.hand.players.find((p) => p.disclosure === 'hidden')
  if (!hidden) return
  const owner = hidden.id === f.host.me.id ? host : guest
  const other = owner === host ? guest : host
  // Before the reveal the other player sees no cards for that seat.
  const before = other.send('room', { code })
  assert.deepEqual(
    before.hand.players.find((p) => p.id === hidden.id).cards,
    [null, null],
  )
  // The owner always sees their own cards.
  assert.ok(
    owner.send('room', { code }).hand.players.find((p) => p.id === hidden.id).cards.every(Boolean),
  )
  owner.send('disclose', { code, number: room.hand.number, show: true })
  const after = other.send('room', { code })
  assert.ok(after.hand.players.find((p) => p.id === hidden.id).cards.every(Boolean))
})

test('The last-hand recap is visible to members after the next deal', (t) => {
  const f = table(t, { schedule, auto: true })
  const { host, guest, code, advance } = f
  const { hand } = host.send('deal', { code })
  let room = host.send('room', { code })
  while (!room.hand.done) {
    const actor = room.hand.players[room.hand.actor].id
    const who = actor === f.host.me.id ? host : guest
    who.send('act', { code, type: 'fold', turn: room.hand.turn, number: room.hand.number })
    room = host.send('room', { code })
  }
  const number = room.hand.number
  assert.equal(room.hand.recap, undefined, 'no recap while the hand is current')
  advance(RESULT_MS + 1)
  f.tick()
  room = host.send('room', { code })
  assert.notEqual(room.hand.number, number, 'a new hand was dealt')
  const recap = room.hand.recap
  assert.equal(recap.number, number)
  assert.ok(recap.results.length >= 1)
  assert.ok(recap.events.some((e) => typeof e.text === 'string'))
  // Non-members never receive the recap.
  const outsider = f.client('RecapOutsider')
  const seen = outsider.send('watch', { key: room.broadcast })
  assert.equal(seen.hand.recap, undefined)
})

test('A custom schedule survives a restart and keeps its level mark', (t) => {
  const f = table(t, { schedule })
  const { host, code, restart, advance } = f
  host.send('deal', { code })
  advance(120_001)
  restart()
  const room = host.send('room', { code })
  assert.deepEqual(room.cfg.schedule, normalised)
  assert.ok(room.blinds)
  assert.equal(room.blinds.level, 0)
  assert.equal(levelAt({ cfg: room.cfg, started: room.levelStart, level: { i: 0, at: 0, hands: 0 } }).sb, 5)
})

test('A tournament created with a custom schedule uses it from the first round', (t) => {
  const f = fixture()
  let now = 1_800_000_000_000
  t.mock.method(Date, 'now', () => now)
  const host = f.client('TourneyHost')
  const second = f.client('TourneyB')
  const third = f.client('TourneyC')
  const { code } = host.send('create', {
    ...setup,
    tourney: true,
    size: 3,
    field: 6,
    schedule: [
      { sb: 5, bb: 10, hands: 1 },
      { sb: 20, bb: 40, hands: 1 },
      { sb: 50, bb: 100 },
    ],
  })
  for (const p of [second, third]) p.send('join', { code, stack: setup.stack })
  const first = host.send('deal', { code })
  // The tournament form no longer sends a single-timer level; the schedule seeds it.
  assert.equal(first.hand.sb, 5)
  assert.equal(first.hand.bb, 10)
  assert.equal(first.blinds.levels, 3)
  assert.equal(first.blinds.next.sb, 20)
  // Every level is stored in the normalised shape and survives a restart.
  assert.deepEqual(
    first.cfg.schedule.map((l) => [l.sb, l.bb, l.hands, l.minutes]),
    [
      [5, 10, 1, 0],
      [20, 40, 1, 0],
      [50, 100, 0, 0],
    ],
  )
  f.restart()
  const again = host.send('room', { code })
  assert.equal(again.cfg.schedule.length, 3)
  assert.equal(again.hand.bb, 10)
})

test('A tournament schedule advances one level per round when levels end on hands', (t) => {
  const f = fixture()
  let now = 1_800_000_000_000
  t.mock.method(Date, 'now', () => now)
  const host = f.client('RoundHost')
  const players = [host, f.client('RoundB'), f.client('RoundC')]
  const { code } = host.send('create', {
    ...setup,
    tourney: true,
    size: 3,
    field: 6,
    schedule: [
      { sb: 5, bb: 10, hands: 1 },
      { sb: 20, bb: 40, hands: 1 },
      { sb: 50, bb: 100 },
    ],
  })
  for (const p of players.slice(1)) p.send('join', { code, stack: setup.stack })
  host.send('deal', { code })
  const seen = []
  for (let round = 0; round < 3; round++) {
    let room = host.send('room', { code })
    if (!room.hand || room.champion) break
    seen.push(room.hand.bb)
    // Fold the hand out, then wait past the result window so the next round deals.
    while (!room.hand.done) {
      const actor = room.hand.players[room.hand.actor].id
      const who = players.find((p) => p.me.id === actor)
      who.send('act', { code, type: 'fold', turn: room.hand.turn, number: room.hand.number })
      room = host.send('room', { code })
    }
    now = Math.max(now, room.hand.showUntil) + 1
    f.tick()
  }
  assert.deepEqual(seen.slice(0, 3), [10, 40, 100])
})
