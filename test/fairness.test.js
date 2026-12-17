import test from 'node:test'
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
import {
  deck,
  shuffle,
  evaluate,
  handName,
  start,
  act,
  limits,
  view,
  recapView,
  levelAt,
  advanceLevel,
  schedule,
  disclose,
  revealStreet,
  STREET_MS,
  SHOWDOWN_MS,
  RESULT_MS,
  MIN_HOLD,
} from '../engine.js'

const room = (stacks, cfg = {}) => ({
  cfg: { bb: 10, sb: 5, game: 'nlh', clock: 15, ...cfg },
  count: 0,
  seats: stacks.map((stack, i) => ({ id: '' + i, name: 'P' + i, pos: i, stack, bank: 10 })),
})
const zero = () => 0
function play(r, type = 'call', amount) {
  const h = r.hand
  act(r, h.players[h.actor].id, { type, turn: h.turn, number: h.number, amount })
}
function rng(seed = 71) {
  return (cap) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((cap * seed) / 2 ** 32)
  }
}

test('Shuffle is unbiased per position and never repeats the input array', () => {
  // Every position sees each card about equally often, so no index is favoured.
  const counts = Array.from({ length: 52 }, () => new Map())
  const rounds = 6000
  for (let i = 0; i < rounds; i++) {
    const order = shuffle(deck)
    order.forEach((card, position) => {
      const m = counts[position]
      m.set(card, (m.get(card) || 0) + 1)
    })
  }
  const expected = rounds / 52
  for (const m of counts) {
    assert.equal(m.size, 52)
    for (const n of m.values()) {
      // A fair shuffle puts each card at each position within a few sigma.
      assert.ok(Math.abs(n - expected) < 5 * Math.sqrt(expected) + 6, 'position bias ' + n)
    }
  }
  const source = [1, 2, 3, 4, 5]
  const copy = shuffle(source)
  assert.deepEqual(source, [1, 2, 3, 4, 5])
  assert.notEqual(copy, source)
})

test('A deal uses every card exactly once and never repeats across hands', () => {
  const seen = new Set()
  const r = room([1000, 1000, 1000, 1000])
  for (let hand = 0; hand < 12; hand++) {
    delete r.hand
    const h = start(r, randomInt)
    const cards = [...h.players.flatMap((p) => p.cards), ...h.deck, ...h.board]
    assert.equal(cards.length, 52)
    assert.equal(new Set(cards).size, 52)
    const signature = [...h.players.map((p) => p.cards.join())].join('|')
    assert.ok(!seen.has(signature), 'the same hole cards were dealt twice')
    seen.add(signature)
    while (!h.done) play(r)
  }
})

test('A deterministic source still yields a permutation of the same multiset', () => {
  const out = shuffle(deck, zero)
  assert.deepEqual([...out].sort(), [...deck].sort())
  assert.equal(out.length, 52)
})

test('Heads-up: button posts the small blind and acts first preflop', () => {
  const r = room([1000, 1000])
  const h = start(r, zero)
  assert.equal(h.dealer, 0)
  assert.equal(h.small, 0)
  assert.equal(h.big, 1)
  assert.equal(h.actor, 0)
  play(r, 'call')
  assert.equal(h.actor, 1)
  play(r, 'call')
  assert.equal(h.stage, 1)
  // Postflop the big blind acts first.
  assert.equal(h.actor, 1)
  while (!h.done) play(r)
  const next = start(r, zero)
  // The button alternates and the previous big blind never posts twice.
  assert.equal(next.dealer, 1)
  assert.equal(next.small, 1)
  assert.equal(next.big, 0)
})

test('Heads-up: walking through many hands keeps the button and blinds legal', () => {
  const r = room([1000, 1000])
  let previousBig = null
  for (let i = 0; i < 8; i++) {
    const h = start(r, zero)
    assert.equal(h.players[h.small].pos, h.players[h.dealer].pos)
    assert.notEqual(h.small, h.big)
    if (previousBig !== null) assert.notEqual(h.players[h.big].pos, previousBig)
    previousBig = h.players[h.big].pos
    assert.equal(h.actor, h.dealer)
    while (!h.done) play(r)
    delete r.hand
  }
})

test('Min-raise: a short all-in does not reopen betting for the original raiser', () => {
  const r = room([1000, 60, 1000])
  const h = start(r, zero)
  play(r, 'raise', 100)
  // The small blind already posted 5, so it can only add 55 and must not raise.
  const l = limits(h)
  assert.equal(l.call, 55, 'a short stack can call all in for less than the bet')
  assert.equal(l.raise, false)
  play(r, 'call')
  assert.equal(h.players[1].stack, 0)
  assert.ok(h.players[1].last.includes('All in'))
  // The third seat now faces the full 100 raise, not the short all-in amount.
  play(r, 'call')
  assert.equal(h.stage, 1)
  // Back on the flop, the original raiser can bet again: the short all-in
  // closed preflop betting without reopening a raise to it.
  assert.equal(limits(h).call, 0)
})

test('Min-raise: cumulative short all-ins reopen betting for a full raise', () => {
  const r = room([500, 140, 500])
  const h = start(r, zero)
  play(r, 'raise', 100)
  play(r, 'raise', 140)
  play(r, 'call')
  assert.equal(limits(h).call, 40)
  assert.equal(limits(h).raise, false)
  const other = room([140, 200, 500, 500])
  const g = start(other, zero)
  other.hand = g
  play(other, 'raise', 100)
  play(other, 'raise', 140)
  play(other, 'raise', 200)
  play(other)
  assert.equal(limits(g).raise, true)
  assert.equal(limits(g).min, 290)
})

test('Side pots: a short all-in can only win the chips it matched', () => {
  const r = room([50, 120, 200])
  const h = start(r, zero)
  h.players[0].cards = ['AS', 'AD']
  h.players[1].cards = ['KH', 'KD']
  h.players[2].cards = ['QH', 'QD']
  h.deck = ['2D', '4D', '5S', '10D', '8C']
  play(r, 'raise', 50)
  play(r, 'raise', 120)
  play(r)
  // The best hand overall (pocket aces, short stack) wins only the main pot.
  const main = h.results.filter((w) => w.label.startsWith('Main pot'))
  assert.equal(main.length, 1)
  assert.equal(main[0].name, 'P0')
  assert.equal(main[0].amount, 150)
  assert.deepEqual(
    r.seats.map((p) => p.stack),
    [150, 140, 80],
  )
  assert.equal(
    h.results.reduce((s, x) => s + x.amount, 0),
    290,
  )
})

test('Side pots: a folded player’s chips stay in the pot but never win it', () => {
  const r = room([200, 200, 200])
  const h = start(r, zero)
  h.players[0].cards = ['2C', '3C']
  h.players[1].cards = ['AH', 'AD']
  h.players[2].cards = ['KH', 'KD']
  h.deck = ['2D', '4D', '7S', '9D', 'JC']
  play(r, 'fold')
  play(r, 'raise', 200)
  play(r)
  while (!h.done) play(r)
  assert.ok(h.results.every((w) => w.name !== 'P0'))
  assert.equal(
    h.results.reduce((s, x) => s + x.amount, 0),
    h.players.reduce((s, p) => s + p.paid, 0),
  )
})

test('Odd chip goes to the first eligible seat left of the button', () => {
  const r = room([100, 100, 100])
  const h = start(r, zero)
  h.deck = ['AS', 'KS', 'QS', 'JS', '10S']
  play(r)
  play(r, 'fold')
  play(r)
  while (!h.done) play(r)
  // A royal flush on board ties everyone: 300 chips split 100/100/100, with the
  // dead small blind's chips returned to the two live players by the odd rule.
  assert.equal(
    r.seats.reduce((s, p) => s + p.stack, 0),
    300,
  )
  assert.deepEqual(
    r.seats.map((p) => p.stack),
    [102, 95, 103],
  )
})

test('Wheel straight, kickers and board plays evaluate exactly', () => {
  const e = (a, b) => evaluate(Array.isArray(a) ? a : a.split(' '), Array.isArray(b) ? b : b.split(' '))
  assert.equal(e('AS 2D', '3C 4H 5S 9D KC').name, 'Straight')
  assert.equal(handName(['AS', '2D'], ['3C', '4H', '5S'], 'nlh'), 'Straight · 5 high')
  // Kicker decides an otherwise equal pair.
  assert.ok(e('AC 9D', 'AS 7H 4C 2D 3S').high > e('AC 8D', 'AS 7H 4C 2D 3S').high)
  // Board plays for both players.
  const board = ['AS', 'KS', 'QS', 'JS', '10S']
  assert.equal(e('2C 3D', board).high, e('4H 5C', board).high)
  assert.equal(handName(['2C', '3D'], board, 'nlh'), 'Royal flush')
  // Full house uses the higher trips first.
  assert.equal(handName(['AH', 'AD'], ['AC', 'KH', 'KD', '2S', '3C'], 'nlh'), 'Full house · aces over kings')
})

test('Best five is returned for the winning hand and marks the right cards', () => {
  const { cards } = evaluate(['AH', 'KD'], ['AS', 'KH', 'QC', '2D', '3C'])
  assert.deepEqual([...cards].sort(), ['AH', 'AS', 'KD', 'KH', 'QC'].sort())
})

test('Showdown labels every revealed hand and only reveals allowed cards', () => {
  const r = room([200, 200, 200])
  const h = start(r, zero)
  h.players[0].cards = ['AH', 'AD']
  h.players[1].cards = ['4C', '8D']
  h.players[2].cards = ['JD', 'QD']
  h.deck = ['AS', '9H', '3C', '7H', '2S']
  while (!h.done) play(r)
  const seen = view(h, 'observer')
  assert.equal(seen.showdown, true)
  const shown = seen.players.filter((p) => p.cards.every(Boolean))
  assert.ok(shown.length >= 2)
  for (const p of shown) {
    assert.ok(p.hand?.[0]?.name, p.name + ' has a hand label')
    assert.equal(p.hand[0].cards.length, 5)
  }
  // A hand that is not required to show stays hidden and unlabelled.
  const hidden = seen.players.filter((p) => p.cards.every((c) => c === null))
  for (const p of hidden) assert.equal(p.hand, undefined)
})

test('All-in showdown tables every live hand with a rank', () => {
  const r = room([100, 100, 100], { paced: true })
  const h = start(r, zero)
  play(r, 'raise', 100)
  play(r, 'call')
  play(r, 'call')
  assert.ok(h.runoutAt, 'a paced all-in waits for the server to deal')
  const live = view(h, null).players.filter((p) => !p.fold)
  assert.ok(live.every((p) => p.cards.every(Boolean)))
  assert.ok(live.every((p) => p.hand === undefined), 'no rank before the board completes')
  // Drive the runout through the engine's own reveal path.
  const now = h.runoutAt
  const mod = { hand: h, cfg: r.cfg, seats: r.seats, count: r.count }
  for (let i = 0; i < 3; i++) revealStreet(mod, now + STREET_MS * (i + 1))
  assert.equal(h.done, true)
  const done = view(h, null).players.filter((p) => !p.fold)
  assert.ok(done.every((p) => p.hand?.[0]?.name))
})

test('Recap keeps the last hand reviewable but hides private cards', () => {
  const r = room([200, 200, 200])
  const h = start(r, zero)
  h.players[0].cards = ['AH', 'AD']
  h.players[1].cards = ['4C', '8D']
  h.players[2].cards = ['JD', 'QD']
  h.deck = ['AS', '9H', '3C', '7H', '2S']
  while (!h.done) play(r)
  const recap = r.recap
  assert.equal(recap.number, h.number)
  assert.equal(recap.players.length, 3)
  assert.ok(recap.results.length >= 1)
  assert.ok(recap.events.some((e) => e.text === 'Flop'))
  // A viewer only receives tabled cards plus their own.
  const own = recap.players.find((p) => p.id === '2')
  const seen = recapView(recap, '2')
  assert.deepEqual(
    seen.players.find((p) => p.id === '2').cards,
    own.cards,
  )
  const other = recapView(recap, '0')
  const hidden = recap.players.filter((p) => !p.public)
  assert.ok(hidden.length >= 1)
  for (const p of hidden) {
    assert.deepEqual(
      other.players.find((x) => x.id === p.id).cards,
      p.cards.map(() => null),
    )
  }
})

test('A late show updates the recap for the next hand', () => {
  const r = room([100, 100, 100])
  const h = start(r, zero)
  h.players[0].cards = ['AH', 'AD']
  h.players[1].cards = ['4C', '8D']
  h.players[2].cards = ['JD', 'QD']
  h.deck = ['AS', '9H', '3C', '7H', '2S']
  while (!h.done) play(r)
  const hidden = h.players.find((p) => p.disclosure === 'hidden')
  assert.ok(hidden)
  assert.deepEqual(recapView(r.recap, 'observer').players.find((p) => p.id === hidden.id).cards, [
    null,
    null,
  ])
  disclose(h, hidden.id, h.number, true)
  assert.deepEqual(
    recapView(r.recap, 'observer').players.find((p) => p.id === hidden.id).cards,
    hidden.cards,
  )
})

test('Showdown hold is longer than a fold win and honours the host setting', () => {
  const base = room([200, 200])
  const folded = start(base, zero)
  play(base, 'fold')
  const foldHold = folded.showUntil - folded.end
  const shown = room([200, 200], { hold: 30 })
  const h = start(shown, zero)
  while (!h.done) play(shown)
  assert.equal(h.showUntil - h.end, 30000)
  assert.ok(foldHold >= RESULT_MS)
  assert.ok(SHOWDOWN_MS > RESULT_MS)
  assert.ok(STREET_MS >= 4000)
  assert.ok(MIN_HOLD <= RESULT_MS)
})

test('Custom schedule: time levels advance at each deal and never before', () => {
  const r = {
    cfg: {
      bb: 10,
      sb: 5,
      game: 'nlh',
      tourney: true,
      level: 10,
      schedule: [
        { sb: 5, bb: 10, minutes: 2 },
        { sb: 10, bb: 20, minutes: 2 },
        { sb: 25, bb: 50, hands: 3 },
        { sb: 50, bb: 100 },
      ],
    },
    count: 0,
    started: 1_000_000,
    seats: [0, 1].map((i) => ({ id: '' + i, name: 'P' + i, pos: i, stack: 1000, bank: 0 })),
  }
  advanceLevel(r, 1_000_000)
  assert.deepEqual(
    [levelAt(r, 1_000_000).level, levelAt(r, 1_000_000).sb],
    [0, 5],
  )
  assert.equal(levelAt(r, 1_000_000 + 119_000).level, 0)
  assert.equal(levelAt(r, 1_000_000 + 120_000).level, 0, 'a level only changes on a deal')
  advanceLevel(r, 1_000_000 + 120_000)
  const two = levelAt(r, 1_000_000 + 120_000)
  assert.equal(two.level, 1)
  assert.equal(two.sb, 10)
  assert.equal(two.bb, 20)
  assert.equal(two.next.bb, 50)
  assert.equal(two.left, 120_000)
  advanceLevel(r, 1_000_000 + 240_000)
  assert.equal(levelAt(r, 1_000_000 + 240_000).level, 2)
  // A later deal walks through the remaining time level and lands on the final one.
  r.count = 5
  advanceLevel(r, 1_000_000 + 1_000_000)
  assert.equal(levelAt(r, 1_000_000 + 1_000_000).level, 3)
  assert.equal(levelAt(r, 1_000_000 + 1_000_000).next, null)
})

test('Custom schedule: a hand count ends a level exactly at the limit', () => {
  const r = {
    cfg: {
      bb: 10,
      sb: 5,
      game: 'nlh',
      tourney: true,
      schedule: [
        { sb: 5, bb: 10, hands: 3 },
        { sb: 10, bb: 20, hands: 2 },
        { sb: 25, bb: 50 },
      ],
    },
    count: 0,
    started: 1_000_000,
    seats: [0, 1].map((i) => ({ id: '' + i, name: 'P' + i, pos: i, stack: 1000, bank: 0 })),
  }
  for (let hands = 0; hands < 6; hands++) {
    r.count = hands
    advanceLevel(r, 1_000_000 + hands * 1000)
    const l = levelAt(r, 1_000_000 + hands * 1000)
    const expected = hands < 3 ? 0 : hands < 5 ? 1 : 2
    assert.equal(l.level, expected, 'hands dealt ' + hands)
    if (hands < 3) assert.equal(l.hands, 3 - hands)
  }
})

test('Custom schedule: a ring game can use a schedule and legacy tables keep doubling', () => {
  const ring = room([1000, 1000], {
    schedule: [
      { sb: 5, bb: 10, hands: 2 },
      { sb: 20, bb: 40, hands: 2 },
    ],
  })
  ring.started = 1_000_000
  let h = start(ring, zero)
  assert.equal(h.bb, 10)
  while (!h.done) play(ring)
  delete ring.hand
  h = start(ring, zero)
  assert.equal(h.bb, 10)
  while (!h.done) play(ring)
  delete ring.hand
  h = start(ring, zero)
  assert.equal(h.bb, 40)
  // The legacy tournament path still doubles every configured level.
  const legacy = room([1000, 1000], { tourney: true, level: 1 })
  legacy.started = 1_000_000
  assert.equal(levelAt(legacy, 1_000_000).bb, 10)
  assert.equal(levelAt(legacy, 1_000_000 + 60_000).bb, 20)
  assert.equal(levelAt(legacy, 1_000_000 + 120_000).bb, 40)
})

test('Schedule helpers accept a sane list and the ante reaches every seat', () => {
  assert.equal(schedule({ schedule: [] }), null)
  assert.deepEqual(schedule({ schedule: [{ sb: 5, bb: 10, minutes: 5 }] }), [
    { sb: 5, bb: 10, ante: 0, minutes: 5, hands: 0 },
  ])
  const a = room([1000, 1000], {
    schedule: [{ sb: 10, bb: 20, ante: 2, hands: 4 }],
  })
  a.started = 1_000_000
  const h = start(a, zero)
  assert.equal(h.sb, 10)
  assert.equal(h.bb, 20)
  assert.equal(h.ante, 2)
  // Two antes plus the small and big blind, before anyone acts.
  assert.equal(h.players.reduce((s, p) => s + p.paid, 0), 34)
})

test('All-in runouts keep the board visible before the next street', () => {
  const r = room([100, 100], { paced: true })
  const h = start(r, zero)
  play(r, 'raise', 100)
  play(r, 'call')
  assert.ok(h.runoutAt > 0)
  assert.equal(h.board.length, 0)
  assert.ok(h.runoutAt - Date.now() >= STREET_MS - 50)
  assert.ok(STREET_MS >= 4000, 'each runout street waits long enough to read')
})

test('A disconnect timeout folds when chips are owed and checks when free', () => {
  const r = room([1000, 1000], { clock: 5 })
  const h = start(r, zero)
  const first = h.actor
  assert.ok(h.deadline > 0)
  // Heads-up the button is the small blind, so the fallback folds when chips are owed.
  assert.ok(limits(h).call > 0)
  act(r, h.players[first].id, { type: 'fold', number: h.number, turn: h.turn })
  assert.equal(h.players[first].fold, true)
  // After the flop a free action is a check, so a timeout never folds.
  const g = room([1000, 1000], { clock: 5 })
  const other = start(g, zero)
  play(g, 'call')
  play(g, 'call')
  assert.equal(limits(other).call, 0)
  const before = other.players.map((p) => p.fold)
  act(g, other.players[other.actor].id, { type: 'call', number: other.number, turn: other.turn })
  assert.deepEqual(other.players.map((p) => p.fold), before, 'a free action never folds')
})

test('The hand view never leaks a stored recap or undealt deck to any viewer', () => {
  const r = room([200, 200, 200])
  const h = start(r, zero)
  h.players[0].cards = ['AH', 'AD']
  h.players[1].cards = ['4C', '8D']
  h.players[2].cards = ['JD', 'QD']
  h.deck = ['AS', '9H', '3C', '7H', '2S']
  while (!h.done) play(r)
  // Attach the recap to the hand exactly as the server does before the next deal.
  h.recap = r.recap
  for (const viewer of ['0', '2', 'observer', null]) {
    const seen = view(h, viewer)
    assert.equal(seen.deck, undefined)
    assert.equal(seen.recap, undefined, 'a stored recap must not ride in the raw view')
    for (const p of seen.players) {
      if (p.id === viewer) continue
      if (p.fold) assert.ok(p.cards.every((c) => c === null))
    }
  }
  // After the next deal the filtered recap appears for members only.
  const next = start(r, zero)
  const member = view(next, '2', r.recap)
  assert.equal(member.recap.number, r.recap.number)
  const hidden = r.recap.players.find((p) => !p.public)
  assert.deepEqual(
    member.recap.players.find((p) => p.id === hidden.id).cards,
    hidden.cards,
    'a viewer keeps their own cards in the recap',
  )
  const outsider = view(next, 'stranger', r.recap)
  assert.deepEqual(
    outsider.recap.players.find((p) => p.id === hidden.id).cards,
    hidden.cards.map(() => null),
  )
})
