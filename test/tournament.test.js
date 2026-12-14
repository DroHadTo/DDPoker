import test from 'node:test'
import assert from 'node:assert/strict'
import {
  startEvent,
  settleRound,
  dealRound,
  rebalance,
  eventView,
  tableFor,
  running,
} from '../tournament.js'
import { act, view, limits } from '../engine.js'

function make(field, size, game = 'nlh') {
  const r = {
    code: 'event',
    seats: Array.from({ length: field }, (_, i) => ({
      id: 'p' + i,
      pos: i,
      stack: 100,
      name: 'P' + i,
      bank: 0,
    })),
    count: 0,
    cfg: { field, size, game, auto: true, tourney: true, clock: 10, level: 1, sb: 5, bb: 10, bank: 0 },
    pending: [],
  }
  startEvent(r, 10000)
  return r
}
function verify(r) {
  const lengths = r.tables.map((t) => t.seats.length)
  assert.ok(Math.max(...lengths) <= r.cfg.size)
  assert.ok(Math.min(...lengths) >= 2)
  assert.ok(Math.max(...lengths) - Math.min(...lengths) <= 1)
  assert.equal(new Set(r.seats.map((p) => p.id)).size, r.seats.length)
  for (const t of r.tables) {
    assert.equal(new Set(t.seats.map((p) => p.pos)).size, t.seats.length)
    assert.ok(t.seats.every((p) => p.pos >= 0 && p.pos < r.cfg.size))
  }
  assert.equal(
    r.seats.reduce((s, p) => s + p.stack, 0),
    r.order.length * 100,
  )
}
test('Every multi-table size from 3 to 10 balances all fields through 100', () => {
  for (let n = 3; n <= 10; n++)
    for (let count = 2; count <= 100; count++) {
      const r = make(count, n)
      assert.equal(r.tables.length, Math.ceil(count / n))
      verify(r)
    }
})
test('No moves in a live hand, 21 → 20 → 10 final table and no duplicate seats', () => {
  const r = make(21, 10)
  assert.throws(() => rebalance(r))
  for (const n of [20, 10]) {
    for (const t of r.tables) t.hand.done = true
    for (const p of r.seats.slice(n)) {
      r.seats[0].stack += p.stack
      p.stack = 0
    }
    rebalance(r)
    verify(r)
    assert.equal(r.tables.length, n / 10)
  }
})
test('Simultaneous hands, unique history, privacy, hand-for-hand merges and one winner in three variants', () => {
  for (const game of ['nlh', 'plo', 'hilo']) {
    const r = make(35, 7, game),
      numbers = new Set()
    while (!r.champion) {
      verify(r)
      assert.ok(r.round < 100)
      for (const t of r.tables) {
        const h = t.hand
        assert.ok(!numbers.has(h.number))
        numbers.add(h.number)
        while (!h.done) {
          const p = h.players[h.actor],
            l = limits(h)
          assert.equal(tableFor(r, p.id), t)
          assert.ok(
            view(h, p.id).players.every((q) => q.id === p.id || q.cards.every((v) => v === null)),
          )
          act(t, p.id, {
            type: l.raise ? 'raise' : 'call',
            amount: l.max,
            turn: h.turn,
            number: h.number,
          })
        }
        if (running(r)) {
          assert.ok(eventView(r, t.seats[0].id).waiting)
          assert.equal(settleRound(r), false)
          assert.throws(() => dealRound(r))
        }
      }
      assert.equal(settleRound(r), true)
      assert.equal(settleRound(r), false)
      if (!r.champion) dealRound(r, 10000 + r.round * 60000)
    }
    assert.equal(r.places.length, 35)
    assert.equal(new Set(r.places.map((p) => p.id)).size, 35)
    assert.equal(r.places[0].name, r.champion)
    assert.equal(r.seats.find((p) => p.stack).stack, 3500)
  }
})

test('Each table shares bomb-pot cadence and time-bank refreshes', () => {
  const r = make(16, 8)
  r.cfg.bomb = 2
  r.cfg.bank = 15
  for (let i = 1; i <= 10; i++) {
    for (const t of r.tables) {
      assert.equal(t.hand.bomb, i % 2 === 0)
      while (!t.hand.done) {
        const h = t.hand
        act(t, h.players[h.actor].id, { type: 'fold', number: h.number, turn: h.turn })
      }
      if (i === 10) assert.ok(t.seats.every((p) => p.bank === 15))
    }
    settleRound(r)
    if (i < 10) dealRound(r, 10000 + i * 1000)
  }
})
