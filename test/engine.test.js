import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handName, act, start, limits, view, shuffle, deck, evaluate } from '../engine.js'
const room = (stacks, cfg = {}) => ({
  cfg: { bb: 10, sb: 5, game: 'nlh', bank: 10, clock: 15, ...cfg },
  count: 0,
  seats: stacks.map((stack, i) => ({ id: '' + i, name: 'P' + i, pos: i, stack, bank: 10 })),
})
const zero = () => 0
function step(r, type = 'call', amount) {
  const h = r.hand
  act(r, h.players[h.actor].id, { type, turn: h.turn, number: h.number, amount })
}
function rng(seed = 71) {
  return (cap) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((cap * seed) / 2 ** 32)
  }
}
test('Known high hands, ace-low, exact Omaha cards and low qualifier', () => {
  const e = (a, b) => evaluate(a.split(' '), b.split(' '))
  assert.equal(e('AS 5S', '4S 3S 2S 9H KS').name, 'Straight flush')
  assert.equal(e('AC AS', 'AD AH 5S 7C QD').name, 'Four of a kind')
  assert.equal(e('AC AS', 'AD 7D 7S 7C QD').name, 'Full house')
  assert.ok(e('4C 5D', '2H 3D 6C 8D 8H').high > e('AC 5D', '2H 3D 4C 8D 8H').high)
  assert.equal(e('2D 3D 6H 9H', 'AS KS QS JS 10S').name, 'High card')
  assert.equal(e('2D 3D', 'AS KS QS JS 10S').name, 'Straight flush')
  assert.equal(handName(['2D', '3D'], ['AS', 'KS', 'QS', 'JS', '10S'], 'nlh'), 'Royal flush')
  assert.ok(e('AS 2D 9C JS', '4H 5D 7S 8H JC').low)
  assert.ok(!e('AS 2D 9C JS', '4H 5D 9D KH JC').low)
})
test('Heads-up order and hidden cards', () => {
  const r = room([100, 200]),
    h = start(r, zero)
  assert.equal(h.actor, h.dealer)
  assert.equal(h.small, h.dealer)
  const v = view(h, '0')
  assert.equal(v.deck, undefined)
  assert.deepEqual(v.players[1].cards, [null, null])
  step(r)
  step(r)
  assert.equal(h.stage, 1)
  assert.equal(h.actor, h.big)
  step(r, 'fold')
  assert.equal(h.done, true)
  assert.equal(h.showdown, false)
  assert.deepEqual(view(h, '0').players[1].cards, [null, null])
})
test('Short raises do not reopen unless cumulative and reject stale click', () => {
  const r = room([500, 140, 500])
  let h = start(r, zero)
  step(r, 'raise', 100)
  step(r, 'raise', 140)
  step(r)
  assert.equal(limits(h).call, 40)
  assert.equal(limits(h).raise, false)
  assert.throws(() => act(r, '0', { type: 'call', number: 1, turn: 1 }))
  const other = room([140, 200, 500, 500])
  h = start(other, zero)
  step(other, 'raise', 100)
  step(other, 'raise', 140)
  step(other, 'raise', 200)
  step(other)
  assert.equal(limits(h).raise, true)
  assert.equal(limits(h).min, 290)
})
test('Side pots and returned chips · 50 / 120 / 200', () => {
  const r = room([50, 120, 200]),
    h = start(r, zero)
  h.players[0].cards = ['AS', 'AD']
  h.players[1].cards = ['KH', 'KD']
  h.players[2].cards = ['QH', 'QD']
  h.deck = ['2D', '4D', '5S', '10D', '8C']
  step(r, 'raise', 50)
  step(r, 'raise', 120)
  step(r)
  assert.deepEqual(
    r.seats.map((p) => p.stack),
    [150, 140, 80],
  )
  assert.equal(
    h.results.reduce((s, x) => s + x.amount, 0),
    290,
  )
  const a = room([200, 50, 120])
  start(a, zero)
  step(a, 'raise', 200)
  step(a)
  step(a)
  assert.equal(a.hand.results.find((x) => x.refund).amount, 80)
})
test('Tied board with odd chip to first eligible seat left of button', () => {
  const r = room([100, 100, 100]),
    h = start(r, zero)
  h.deck = ['AS', 'KS', 'QS', 'JS', '10S']
  step(r)
  step(r, 'fold')
  step(r)
  while (!h.done) step(r)
  assert.deepEqual(
    r.seats.map((s) => s.stack),
    [102, 95, 103],
  )
})
test('Pot-limit cap, bank is usable only once per turn', () => {
  const r = room([1000, 1000, 1000], { game: 'plo' }),
    h = start(r, zero)
  assert.equal(limits(h).max, 35)
  assert.throws(() => step(r, 'raise', 36))
  const by = h.deadline
  step(r, 'bank')
  assert.equal(h.deadline, by + 10000)
  assert.throws(() => step(r, 'bank'))
})
test('24k four-card shuffles, deterministic order and distribution', () => {
  const rand = rng(),
    counts = {}
  for (let i = 0; i < 24000; i++) {
    const s = shuffle([0, 1, 2, 3], rand).join('')
    counts[s] = (counts[s] || 0) + 1
  }
  const chi = Object.values(counts).reduce((s, x) => s + (x - 1000) ** 2 / 1000, 0)
  console.log('Shuffle chi-square', chi)
  assert.equal(Object.keys(counts).length, 24)
  assert.ok(chi < 41.6)
  assert.deepEqual(shuffle(deck, rng(32)), shuffle(deck, rng(32)))
})
test('10,000 legal turns across table sizes and variants, unique cards and balanced stacks', () => {
  const rand = rng(92)
  let turns = 0
  while (turns < 10000) {
    const r = room(
      Array.from({ length: rand(9) + 2 }, () => rand(300) + 1),
      {
        game: ['nlh', 'plo', 'hilo'][rand(3)],
        double: !!rand(2),
        bomb: rand(4) ? 0 : 1,
        ante: rand(4),
        straddle: !!rand(2),
      },
    )
    const chips = r.seats.reduce((v, p) => v + p.stack, 0)
    const h = start(r, rand)
    while (!h.done) {
      const l = limits(h)
      if (rand(7) === 0) step(r, 'fold')
      else if (l.raise && rand(4) === 0) step(r, 'raise', rand(2) ? l.min : l.max)
      else step(r)
      turns++
      const cards = [...h.players.flatMap((p) => p.cards), ...h.deck, ...h.board, ...h.second]
      assert.equal(cards.length, 52)
      assert.equal(new Set(cards).size, 52)
      assert.ok(h.players.every((p) => p.stack >= 0))
      assert.equal(
        h.players.reduce((n, p) => n + p.stack + (h.done ? 0 : p.paid), 0),
        chips,
      )
    }
    assert.equal(
      r.seats.reduce((n, p) => n + p.stack, 0),
      chips,
    )
  }
})
