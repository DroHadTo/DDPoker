// Standalone tests for the current local build with a fresh in-memory database only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, setup } from './support.js'
import { start, act, view, limits, deck, verifyDeal, vote } from '../engine.js'
import { randomInt } from 'node:crypto'
function room(extra = {}) {
  const f = fixture(),
    players = ['PlayerAlpha', 'PlayerBeta', 'PlayerCharlie', 'PlayerDelta', 'PlayerEcho'].map((name) =>
      f.client(name),
    )
  const [host, b, c, spectator, outside] = players
  const cfg = { ...setup, observe: true, ...extra }
  const { code } = host.send('create', cfg)
  for (const [i, p] of [b, c].entries()) p.send('join', { code, stack: cfg.stack, pos: i + 1 })
  const snapshot = () =>
    f.db.prepare("SELECT body FROM entities WHERE kind='rooms' AND id=?").get(code).body
  const withId = (id) => players.find((x) => x.me.id === id)
  return { ...f, host, b, c, spectator, outside, code, players, withId, snapshot }
}
test('Denied operations leave all persisted hand, chip and result state unchanged', () => {
  const f = room()
  const { host, b, c, spectator, outside, code, snapshot, withId } = f
  const { hand } = host.send('deal', { code })
  const p = withId(hand.players[hand.actor].id)
  const intent = { number: hand.number, turn: hand.turn, code }
  const before = snapshot()
  for (const viewer of [host, b, c, spectator, outside]) {
    if (viewer !== p) assert.throws(() => viewer.send('act', { ...intent, type: 'call' }))
    for (const op of ['stack', 'refill', 'result', 'disclose', 'deal', 'close', 'configure'])
      assert.throws(() => viewer.send(op, { ...intent, id: b.me.id, amount: 500, show: true }))
  }
  for (const amount of [-1, 0, 0.5, hand.limits.max + 1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => p.send('act', { ...intent, type: 'raise', amount }))
  assert.equal(snapshot(), before)
  for (const key of ['cards', 'deck', 'stack', 'id', 'results'])
    assert.throws(() => p.send('act', { ...intent, type: 'call', [key]: null }), /Unexpected play data/)
  assert.equal(snapshot(), before)
  const next = p.send('act', { ...intent, type: 'call' })
  const after = snapshot()
  assert.notEqual(after, before)
  assert.throws(() => p.send('act', { ...intent, type: 'call' }))
  assert.equal(snapshot(), after)
  assert.equal(next.hand.turn, hand.turn + 1)
})
test('Browser copies cannot rewrite cards, active seat, deck or chips, including across restart', () => {
  const { host, b, c, code, snapshot, restart, spectator, outside } = room()
  host.send('deal', { code })
  const before = snapshot()
  for (const p of [host, b, c, spectator, outside]) {
    // Simulate local display edits on a JSON copy, precisely as a browser sees it.
    const data = JSON.parse(JSON.stringify(p.send(p === spectator ? 'observe' : 'room', { code })))
    if (p === outside) {
      assert.equal(data.hand, undefined)
      continue
    }
    assert.ok(!Object.hasOwn(data.hand, 'deck'))
    assert.ok(!JSON.stringify(data).includes('dealHash'))
    assert.equal(data.hand.players.filter((q) => q.cards.some(Boolean)).length, p === spectator ? 0 : 1)
    data.hand.players[0].cards.length = 0
    data.hand.actor = 99
    data.seats[0].stack = 0
    data.hand.results.push({})
    assert.equal(snapshot(), before)
  }
  restart()
  assert.deepEqual(JSON.parse(snapshot()), JSON.parse(before))
  const h = JSON.parse(before).hand
  for (const p of [host, b, c]) {
    const { hand } = p.send('room', { code })
    assert.deepEqual(
      hand.players.find((q) => q.id === p.me.id).cards,
      h.players.find((q) => q.id === p.me.id).cards,
    )
  }
})
test('Tournaments reject chip edits through the full hand cycle and retain their starting chip pool', () => {
  const { host, b, c, code, snapshot, withId } = room({ tourney: true, field: 14 })
  host.send('cohost', { code, id: b.me.id })
  const check = () => {
    const before = snapshot()
    for (const p of [host, b, c])
      for (const op of ['stack', 'refill'])
        assert.throws(() => p.send(op, { code, id: c.me.id, amount: 150 }))
    assert.equal(snapshot(), before)
  }
  check()
  let h = b.send('deal', { code }).hand
  check()
  while (!h.done)
    h = withId(h.players[h.actor].id).send('act', {
      code,
      type: 'fold',
      number: h.number,
      turn: h.turn,
    }).hand
  check()
  const v = host.send('room', { code })
  assert.equal(
    v.seats.reduce((n, p) => n + p.stack, 0),
    3 * setup.stack,
  )
  assert.equal(v.event.round, 1)
})
test('Ring seats have one buy-in. Leaving and restarting preserve both wins and losses', () => {
  const { host, b, c, code, withId, restart, snapshot } = room()
  const deny = () => {
    const before = snapshot()
    for (const player of [host, b, c])
      for (const op of ['stack', 'refill'])
        assert.throws(() => player.send(op, { code, id: b.me.id, amount: 200 }), /disabled/)
    assert.equal(snapshot(), before)
  }
  deny()
  let h = host.send('deal', { code }).hand
  while (!h.done)
    h = withId(h.players[h.actor].id).send('act', {
      code,
      type: 'fold',
      number: h.number,
      turn: h.turn,
    }).hand
  deny()
  assert.throws(() => host.send('bot', { code }))
  for (const p of h.players.filter((p) => p.stack !== p.initial)) {
    const player = withId(p.id)
    player.send('leave', { code })
    restart()
    assert.equal(player.send('room', { code }).returnStack, p.stack)
    assert.throws(() => player.send('join', { code, pos: p.pos, stack: setup.stack }))
    const back = player.send('join', { code, pos: p.pos, stack: p.stack })
    assert.equal(back.seats.find((s) => s.id === p.id).stack, p.stack)
    assert.equal(
      back.seats.reduce((sum, s) => sum + s.stack, 0),
      300,
    )
    assert.equal(
      back.ledger.reduce((sum, s) => sum + s.input, 0),
      300,
    )
    assert.equal(
      back.ledger.reduce((sum, s) => sum + s.out, 0),
      0,
    )
    assert.ok(back.ledger.every((s) => !Object.hasOwn(s, 'reserved')))
  }
})
test('A zero balance stays zero even after releasing the seat', (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { host, code, withId, restart, tick } = room({ stack: 10 })
  let busted
  for (let trial = 0; trial < 8 && !busted; trial++) {
    let h = host.send('deal', { code }).hand
    while (!h.done) {
      if (h.runoutAt) {
        now = h.runoutAt
        tick()
        h = host.send('room', { code }).hand
      } else
        h = withId(h.players[h.actor].id).send('act', {
          code,
          type: 'call',
          turn: h.turn,
          number: h.number,
        }).hand
    }
    now += 15001
    busted = h.players.find((p) => p.stack === 0)
  }
  assert.ok(busted)
  const p = withId(busted.id)
  p.send('leave', { code })
  restart()
  assert.equal(p.send('room', { code }).returnStack, 0)
  for (const stack of [0, 1, 10, 100])
    assert.throws(() => p.send('join', { code, pos: busted.pos, stack }))
})
test('Waitlist and approval restore only the reserved stack', () => {
  for (const approval of [false, true]) {
    const { host, code, b, c, outside, withId, restart } = room({ size: 3, min: 20, max: 200 })
    let h = host.send('deal', { code }).hand
    while (!h.done)
      h = withId(h.players[h.actor].id).send('act', {
        code,
        type: 'fold',
        number: h.number,
        turn: h.turn,
      }).hand
    const target = h.players.find((p) => p.id !== host.me.id && p.stack !== 100)
    const p = withId(target.id)
    const other = p === b ? c : b
    p.send('leave', { code })
    outside.send('join', { code, pos: target.pos, stack: 80 })
    if (approval) host.send('configure', { code, sb: 5, bb: 10, clock: 30, auto: false, approval })
    assert.throws(() => p.send('join', { code, stack: 150 }))
    p.send('join', { code, stack: target.stack })
    restart()
    other.send('leave', { code })
    if (approval) host.send('approve', { code, id: target.id })
    const back = p.send('room', { code })
    assert.equal(back.seats.find((s) => s.id === target.id).stack, target.stack)
    assert.equal(back.pending.length, 0)
  }
})
test('A legacy table keeps its live deal but never guesses an old withdrawal', () => {
  const { host, code, b, db, snapshot, restart, withId } = room()
  b.send('leave', { code })
  const { hand } = host.send('deal', { code })
  const r = JSON.parse(snapshot())
  delete r.integrityVersion
  delete r.dealHash
  delete r.ledger[b.me.id].reserved
  r.pending.push({ id: b.me.id, pos: 1, stack: 100 })
  db.prepare("UPDATE entities SET body=? WHERE kind='rooms' AND id=?").run(JSON.stringify(r), code)
  restart()
  const v = host.send('room', { code })
  assert.equal(v.pending.length, 0)
  assert.throws(() => b.send('join', { code, pos: 1, stack: 100 }))
  withId(hand.players[hand.actor].id).send('act', {
    code,
    turn: hand.turn,
    number: hand.number,
    type: 'call',
  })
  assert.equal(JSON.parse(snapshot()).dealHash.length, 64)
})
test('The server detects a changed card order or chip balance and stops before settlement', () => {
  const { host, code, db, snapshot, restart, withId } = room()
  const { hand: h } = host.send('deal', { code })
  const before = snapshot()
  for (const change of [
    (r) => r.hand.deck.reverse(),
    (r) => r.hand.players[0].cards.reverse(),
    (r) => r.hand.players[0].stack++,
    (r) => r.ledger[r.seats[0].id].input++,
    (r) => r.hand.deck.pop(),
  ]) {
    const r = JSON.parse(before)
    change(r)
    db.prepare("UPDATE entities SET body=? WHERE kind='rooms' AND id=?").run(JSON.stringify(r), code)
    restart()
    assert.throws(
      () =>
        withId(h.players[h.actor].id).send('act', {
          code,
          type: 'fold',
          turn: h.turn,
          number: h.number,
        }),
      /integrity|balance/,
    )
    assert.equal(snapshot(), JSON.stringify(r))
    assert.equal(db.prepare('SELECT count(*) AS n FROM hands').get().n, 0)
  }
})
test('Deal integrity includes shared and separate streets on two runouts', () => {
  for (const stage of [0, 1, 2]) {
    const r = {
      cfg: { ...setup, twice: true },
      count: 0,
      seats: [0, 1].map((i) => ({ id: String(i), name: 'Seat' + i, pos: i, stack: 100, bank: 0 })),
    }
    const h = start(r)
    while (!h.vote) {
      const l = limits(h)
      act(r, h.players[h.actor].id, {
        type: h.stage === stage && l.raise ? 'raise' : 'call',
        amount: l.max,
        turn: h.turn,
        number: h.number,
      })
      verifyDeal(r)
    }
    for (const id of [...h.vote]) vote(r, id, true)
    verifyDeal(r)
    assert.equal(h.shared, [0, 3, 4][stage])
    assert.ok(h.done)
  }
})
test('Login revocation removes play rights; another room host gets no role in this room', () => {
  const { code, host, b, outside, snapshot } = room()
  const other = outside.send('create', setup)
  assert.throws(() => outside.send('pause', { code }))
  assert.throws(() => host.send('pause', { code: other.code }))
  const { hand } = host.send('deal', { code })
  const old = b.req.headers.cookie
  b.send('logout')
  b.req.headers.cookie = old
  const before = snapshot()
  assert.throws(() => b.send('room', { code }))
  assert.throws(() => b.send('act', { code, number: hand.number, turn: hand.turn, type: 'call' }))
  assert.equal(snapshot(), before)
})
test('Randomized legal play conserves chips and all 52 cards in each betting round', () => {
  let count = 0,
    hands = 0
  const validCards = new Set(deck)
  for (const game of ['nlh', 'plo', 'hilo'])
    for (let size = 2; size <= 10; size++)
      for (let rep = 0; rep < 35; rep++) {
        const cfg = {
          ...setup,
          size,
          game,
          double: rep % 3 === 1,
          ante: rep % 4,
          bomb: rep % 7 === 0 ? 1 : 0,
          straddle: rep % 3 === 2,
        }
        const r = {
          cfg,
          count: 0,
          seats: Array.from({ length: size }, (_, i) => ({
            id: String(i),
            pos: i,
            name: 'Chair' + i,
            stack: randomInt(10, 2000),
            bank: 0,
          })),
        }
        const pool = r.seats.reduce((s, p) => s + p.stack, 0)
        const h = start(r)
        for (let n = 0; n < 250; n++) {
          verifyDeal(r)
          const cards = [...h.players.flatMap((p) => p.cards), ...h.deck, ...h.board, ...h.second]
          assert.equal(cards.length, 52)
          assert.equal(new Set(cards).size, 52)
          assert.ok(cards.every((c) => validCards.has(c)))
          assert.ok(
            h.players.every(
              (p) =>
                Number.isSafeInteger(p.stack) &&
                p.stack >= 0 &&
                Number.isSafeInteger(p.paid) &&
                p.paid >= 0,
            ),
          )
          assert.equal(
            h.players.reduce((s, p) => s + p.stack + (h.done ? 0 : p.paid), 0),
            pool,
          )
          if (h.done) break
          const seen = view(h, 'gallery')
          assert.ok(!seen.deck && seen.players.every((p) => p.cards.every((c) => c === null)))
          const l = limits(h),
            roll = randomInt(10)
          const type = roll < 2 ? 'fold' : roll < 5 && l.raise ? 'raise' : 'call'
          act(r, h.players[h.actor].id, {
            type,
            amount: roll % 2 ? l.max : l.min,
            turn: h.turn,
            number: h.number,
          })
          count++
        }
        assert.ok(h.done)
        assert.equal(
          r.seats.reduce((s, p) => s + p.stack, 0),
          pool,
        )
        hands++
      }
  console.log('Random legal hands:', hands, 'turns:', count)
})
