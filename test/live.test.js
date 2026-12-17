import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, setup } from './support.js'
import { act, start, view, deck, evaluate, handName, shuffle, RESULT_MS, STREET_MS } from '../engine.js'
import { estimate } from '../public/equity.js'

function game(t, extra = {}) {
  const f = fixture()
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const host = f.client('DealerDan'),
    friend = f.client('RiverJack'),
    viewer = f.client('QuietGallery')
  const { code } = host.send('create', {
    ...setup,
    clock: 120,
    password: 'tablepass',
    name: 'Unlisted name',
    ...extra,
  })
  friend.send('join', { code, stack: 100, pos: 1, password: 'tablepass' })
  host.send('chat', { code, msg: 'Players only!' })
  const read = () => host.send('room', { code })
  const deal = () => host.send('deal', { code })
  const action = (type, amount) => {
    const h = read().hand
    const p = h.players[h.actor].id === host.me.id ? host : friend
    return p.send('act', { code, turn: h.turn, number: h.number, type, amount }).hand
  }
  const advance = (ms) => {
    now += ms
    f.tick()
  }
  const watch = (key) => viewer.send('watch', { key })
  return { ...f, host, friend, viewer, code, read, deal, action, watch, advance }
}
test('Watch keys give a separate, signed-in view of live public and private games', (t) => {
  const { host, friend, viewer, code, deal, read, action, watch, restart } = game(t)
  assert.deepEqual(viewer.send('home').broadcasts, [])
  deal()
  const { broadcasts, rooms } = viewer.send('home')
  assert.equal(rooms.length, 0)
  const [{ key }] = broadcasts
  assert.equal(broadcasts[0].public, false)
  assert.notEqual(key, code)
  const seen = watch(key)
  assert.equal(seen.watching, true)
  assert.ok(seen.hand.players.every((p) => p.cards.every((c) => c === null)))
  assert.deepEqual(
    seen.seats.map((s) => s.name),
    ['DealerDan', 'RiverJack'],
  )
  for (const item of [
    code,
    'tablepass',
    'Unlisted name',
    'Players only!',
    host.me.id,
    friend.me.id,
    'invite',
    'ledger',
    'dealHash',
    'accessToken',
    'deck',
    'events',
    'bio',
    'chat',
    'hosting',
    'pic',
  ]) {
    assert.ok(!JSON.stringify([broadcasts, seen]).includes(item), item)
  }
  for (const op of ['chat', 'act', 'join', 'deal', 'pause', 'room', 'replay'])
    assert.throws(() => viewer.send(op, { code: key }))
  assert.throws(() => viewer.send('chat', { code, msg: 'hi' }))
  assert.throws(() => viewer.send('join', { code, pos: 2, stack: 100 }))
  assert.equal(viewer.send('room', { code }).hasAccess, false)
  action('fold')
  assert.equal(watch(key).hand.done, true)
  const winner = read().hand.players.find((p) => !p.fold)
  const client = winner.id === host.me.id ? host : friend
  client.send('disclose', { code, number: 1, show: true })
  restart()
  assert.ok(
    watch(key).hand.players.every((p) => (p.fold ? p.cards.every((c) => !c) : p.cards.every(Boolean))),
  )
  const second = host.send('create', { ...setup, public: true, name: 'Public test' })
  friend.send('join', { code: second.code, pos: 1, stack: 100 })
  host.send('deal', { code: second.code })
  assert.equal(viewer.send('home').broadcasts.find((x) => x.public).name, 'Public test')
  viewer.send('logout')
  assert.throws(() => watch(key), /Sign in/)
})
test('Betting shows only the viewer’s made hand. Percentages require a closed all-in', (t) => {
  const { friend, host, read, action, watch, deal, code, advance, restart } = game(t)
  const key = deal().broadcast
  assert.equal(read().hand.made, undefined)
  action('call')
  action('call')
  const h = read().hand
  assert.equal(h.board.length, 3)
  assert.equal(h.made[0], handName(h.players.find((p) => p.id === host.me.id).cards, h.board, 'nlh'))
  assert.equal(watch(key).hand.made, undefined)
  assert.equal(
    friend.send('room', { code }).hand.players.filter((p) => p.cards.every(Boolean)).length,
    1,
  )
  action('raise', 90)
  assert.equal(read().hand.runoutAt, undefined)
  assert.ok(watch(key).hand.players.every((p) => p.cards.every((c) => !c)))
  const all = action('call')
  assert.ok(all.runoutAt)
  assert.equal(all.made, undefined)
  assert.equal(all.board.length, 3)
  assert.ok(watch(key).hand.players.every((p) => p.cards.every(Boolean)))
  assert.equal(all.limits, null)
  assert.equal(all.results.length, 0)
  assert.throws(() => host.send('act', { code, turn: all.turn, number: 1, type: 'fold' }))
  restart()
  advance(STREET_MS - 1)
  assert.equal(read().hand.board.length, 3)
  advance(1)
  assert.equal(read().hand.board.length, 4)
  advance(STREET_MS)
  const final = read().hand
  assert.equal(final.board.length, 5)
  assert.equal(final.done, true)
  assert.equal(final.runoutAt, undefined)
  assert.ok(final.results.some((w) => !w.refund && w.label.includes(' · ')))
  assert.equal(
    final.results.reduce((n, w) => n + w.amount, 0),
    200,
  )
})
test('Pausing the tournament freezes the level clock and resuming preserves time for results', (t) => {
  const { host, code, deal, advance, read, action } = game(t, { tourney: true, field: 10 })
  const start = deal().levelStart
  advance(46000)
  action('fold')
  host.send('pause', { code, paused: true })
  advance(5000)
  assert.equal(read().frozenAt, start + 46000)
  host.send('pause', { code, paused: false })
  assert.equal(read().levelStart, start + 5000)
  assert.equal(read().nextAt, start + 46000 + RESULT_MS)
  advance(9999)
  assert.equal(read().hand.number, 1)
  advance(1)
  assert.equal(read().hand.number, 2)
  advance(4500)
  action('fold')
  advance(RESULT_MS)
  assert.equal(read().hand.level, 1)
  assert.equal(read().hand.bb, 20)
})
test('A hand ending by folds gets the full result window and keeps refunds separate', (t) => {
  const { deal, action, read, advance, host, friend, code } = game(t, { auto: true })
  deal()
  action('fold')
  const h = read().hand
  assert.equal(h.results.find((w) => w.refund).amount, 5)
  assert.equal(h.results.find((w) => !w.refund).amount, 10)
  for (const p of [host, friend]) p.send('room', { code })
  advance(RESULT_MS - 1)
  assert.equal(read().hand.number, 1)
  assert.throws(deal)
  advance(1)
  assert.equal(read().hand.number, 2)
})
test('All-in equity ignores the order of the actual deck and handles split pots and Omaha', () => {
  assert.throws(() =>
    estimate({
      hands: [
        ['AD', 'AC'],
        [null, null],
      ],
      board: [],
      game: 'nlh',
    }),
  )
  const hands = [
    ['AS', 'KS'],
    ['8D', '8S'],
  ]
  const lock = estimate({ game: 'nlh', board: ['QS', 'JS', '10S'], hands })
  assert.equal(lock.runs, 990)
  assert.equal(lock.exact, true)
  assert.deepEqual(lock.percent, [100, 0])
  const pre = estimate({ game: 'nlh', board: [], hands })
  assert.equal(pre.exact, false)
  assert.ok(pre.percent[0] > 40 && pre.percent[0] < 55)
  assert.deepEqual(
    estimate({ hands, game: 'nlh', board: ['AC', 'KC', 'QC', 'JC', '10C'] }).percent,
    [50, 50],
  )
  for (const game of ['nlh', 'plo', 'hilo']) {
    for (let i = 0; i < 8; i++) {
      const shuffled = shuffle(deck),
        n = game === 'nlh' ? 2 : 4
      const pockets = [shuffled.splice(0, n), shuffled.splice(0, n), shuffled.splice(0, n)]
      const board = shuffled.splice(0, 4)
      const fractions = [0, 0, 0]
      for (const river of shuffled) {
        const scores = pockets.map((p) => evaluate(p, [...board, river]))
        const hi = Math.max(...scores.map((s) => s.high))
        const lo = game === 'hilo' ? Math.max(...scores.map((s) => s.low)) : 0
        const winners = scores.filter((s) => s.high === hi)
        const lows = scores.filter((s) => s.low === lo)
        scores.forEach((s, j) => {
          if (s.high === hi) fractions[j] += (lo ? 0.5 : 1) / winners.length
          if (lo && s.low === lo) fractions[j] += 0.5 / lows.length
        })
      }
      const odds = estimate({ game, board, hands: pockets })
      assert.ok(
        odds.percent.every((v, i) => Math.abs(v - (100 * fractions[i]) / shuffled.length) < 1e-6),
      )
    }
  }
})
test('Player labels update on the flop, turn and river and respect Omaha rules', () => {
  const pocket = ['AH', '9H']
  assert.equal(handName(pocket, ['AD', '4H', '8H'], 'nlh'), 'Pair of aces')
  assert.equal(handName(pocket, ['AD', '4H', '8H', '9D'], 'nlh'), 'Two pair · aces & nines')
  assert.equal(handName(pocket, ['AD', '4H', '8H', '9D', '6H'], 'nlh'), 'Flush · A high')
  assert.equal(
    handName(['2D', '3C', '4H', '9C'], ['AS', 'KS', 'QS', 'JS', '10S'], 'plo'),
    'High card · A',
  )
  assert.equal(handName(['AH', '2H', '9S', 'KC'], ['3H', '4H', '5H'], 'hilo'), 'Straight flush · 5 low')
})

test('A short all-in does not expose the side-pot players while they can still bet', () => {
  const r = {
    cfg: { ...setup, paced: true },
    count: 0,
    button: 2,
    seats: [25, 100, 100].map((stack, pos) => ({ stack, pos, id: 'p' + pos, name: 'P' + pos })),
  }
  const h = start(r)
  function play(type, amount) {
    act(r, h.players[h.actor].id, { type, amount, number: h.number, turn: h.turn })
  }
  play('raise', 25)
  play('call')
  play('call')
  assert.equal(h.stage, 1)
  assert.equal(h.players[0].stack, 0)
  assert.ok(view(h, 'p1').made[0])
  assert.equal(h.runoutAt, undefined)
  assert.ok(view(h, null).players.every((p) => p.cards.every((c) => !c)))
  play('raise', 75)
  assert.equal(h.runoutAt, undefined)
  assert.ok(view(h, null).players.every((p) => p.cards.every((c) => !c)))
  play('call')
  assert.ok(h.runoutAt)
  assert.ok(view(h, null).players.every((p) => p.cards.every(Boolean)))
  assert.equal(view(h, 'p1').made, undefined)
})

test('No read path leaks the deck, deal hash or another player’s hole cards', (t) => {
  const { host, friend, viewer, code, deal, read, watch } = game(t)
  const key = deal().broadcast
  const payloads = {
    hostRoom: read(),
    friendRoom: friend.send('room', { code }),
    spectator: watch(key),
    home: host.send('home'),
    leaderboard: host.send('leaderboard'),
  }
  for (const [label, data] of Object.entries(payloads)) {
    const text = JSON.stringify(data)
    for (const secret of ['"deck"', 'dealHash', 'botAt', 'deckOrder'])
      assert.ok(!text.includes(secret), label + ' exposed ' + secret)
  }
  // Only the viewer's own hole cards are ever present while a hand is live.
  const friendSees = payloads.friendRoom.hand.players.filter((p) => p.cards.every(Boolean))
  assert.deepEqual(friendSees.map((p) => p.name), ['RiverJack'])
  assert.equal(
    payloads.spectator.hand.players.filter((p) => p.cards.some(Boolean)).length,
    0,
  )
  assert.equal(payloads.spectator.hand.recap, undefined)
})
