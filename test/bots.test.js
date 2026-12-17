import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BOT_LEVELS,
  botLevel,
  botAction,
  botView,
  start,
  act,
  limits,
  deck,
  view,
} from '../engine.js'
import { fixture, setup } from './support.js'

const room = (stacks, cfg = {}, levels = []) => ({
  cfg: { bb: 10, sb: 5, game: 'nlh', clock: 15, ...cfg },
  count: 0,
  seats: stacks.map((stack, i) => ({
    id: '' + i,
    name: 'P' + i,
    pos: i,
    stack,
    bank: 10,
    bot: levels.length > 0,
    level: levels[i],
  })),
})
const zero = () => 0
function seatOf(r, h) {
  const p = h.players[h.actor]
  return r.seats.find((s) => s.id === p.id)
}
function play(r, type = 'call', amount) {
  const h = r.hand
  act(r, h.players[h.actor].id, { type, turn: h.turn, number: h.number, amount })
}

test('The allowed difficulty list is exactly easy, medium and hard', () => {
  assert.deepEqual(BOT_LEVELS, ['easy', 'medium', 'hard'])
})

test('A missing or unknown level falls back to medium', () => {
  for (const value of [undefined, null, '', 'impossible', 'HARD', 3, {}, []])
    assert.equal(botLevel(value), 'medium')
  for (const level of BOT_LEVELS) assert.equal(botLevel(level), level)
})

test('The server rejects an unknown difficulty and keeps the default', () => {
  const f = fixture()
  const host = f.client('BotHost')
  const { code } = host.send('create', setup)
  for (const level of ['insane', 'HARD', 5, {}, ['hard']])
    assert.throws(() => host.send('bot', { code, level }), /easy, medium or hard/)
  // No level and a valid level both seat a bot.
  const plain = host.send('bot', { code })
  assert.equal(plain.seats.find((p) => p.bot).level, 'medium')
  const hard = host.send('bot', { code, level: 'hard' })
  assert.equal(hard.seats.filter((p) => p.bot && p.level === 'hard').length, 1)
})

test('A bot added without a level on an older table still plays medium', () => {
  const f = fixture()
  const host = f.client('LegacyBotHost')
  const { code } = host.send('create', setup)
  host.send('bot', { code })
  // Simulate a seat persisted before the level field existed.
  const r = JSON.parse(f.db.prepare("SELECT body FROM entities WHERE kind='rooms' AND id=?").get(code).body)
  for (const p of r.seats) if (p.bot) delete p.level
  f.db
    .prepare("UPDATE entities SET body=? WHERE kind='rooms' AND id=?")
    .run(JSON.stringify(r), code)
  f.restart()
  const view = host.send('room', { code })
  assert.equal(view.seats.find((p) => p.bot).level, 'medium')
  // The engine also defaults a seat object without a level.
  assert.equal(botLevel(undefined), 'medium')
})

test('A host can change a bot level before the first hand but not after', () => {
  const f = fixture()
  const host = f.client('LevelHost')
  const { code } = host.send('create', setup)
  const seated = host.send('bot', { code, level: 'easy' })
  const bot = seated.seats.find((p) => p.bot)
  assert.equal(bot.level, 'easy')
  const changed = host.send('botLevel', { code, id: bot.id, level: 'hard' })
  assert.equal(changed.seats.find((p) => p.id === bot.id).level, 'hard')
  assert.throws(() => host.send('botLevel', { code, id: bot.id, level: 'brutal' }), /easy, medium or hard/)
  host.send('bot', { code, level: 'medium' })
  host.send('deal', { code })
  assert.throws(() => host.send('botLevel', { code, id: bot.id, level: 'easy' }), /first hand/)
})

test('A bot projection never contains another player’s cards or the deck', () => {
  const r = room([1000, 1000, 1000], {}, ['hard', 'hard', 'hard'])
  const h = start(r, () => 0)
  for (let index = 0; index < h.players.length; index++) {
    const v = botView(h, index)
    const text = JSON.stringify(v)
    assert.ok(!text.includes('"deck"'), 'deck leaked')
    assert.ok(!text.includes('dealHash'), 'deal hash leaked')
    assert.ok(!text.includes('"botAt"'), 'bot timer leaked')
    // The bot sees exactly its own two cards.
    assert.deepEqual(v.hole, h.players[index].cards)
    assert.equal(v.hole.length, 2)
    // No other seat exposes cards at all.
    for (const p of v.players) assert.deepEqual(Object.keys(p).sort(), ['fold', 'index', 'last', 'paid', 'put', 'stack'])
  }
  // A full player view still hides everyone else's cards.
  const seen = view(h, '0')
  assert.equal(seen.deck, undefined)
  assert.ok(seen.players.filter((p) => p.cards.some(Boolean)).length <= 1)
})

test('Bots only reference their own hole cards when choosing an action', () => {
  // Two identical tables that differ only in another seat's cards must produce
  // the same bot action for the same seed.
  const build = (opponentCards) => {
    const r = room([1000, 1000], {}, ['hard', 'hard'])
    const h = start(r, () => 0)
    h.players[0].cards = ['AS', 'KS']
    h.players[1].cards = opponentCards
    return { r, h }
  }
  const a = build(['2C', '3D'])
  const b = build(['9H', '9C'])
  const first = botAction(a.h, { id: a.h.players[a.h.actor].id, level: 'hard' }, () => 0)
  const second = botAction(b.h, { id: b.h.players[b.h.actor].id, level: 'hard' }, () => 0)
  assert.deepEqual(first, second)
})

test('Easy is looser and more passive than hard preflop', () => {
  // Deal the same weak hand to each tier and count how often it continues.
  const trials = 400
  const weak = ['7C', '2D']
  const count = (level, rand) => {
    let continued = 0,
      raised = 0
    for (let i = 0; i < trials; i++) {
      const r = room([1000, 1000], {}, [level, level])
      const h = start(r, () => 0)
      h.players[0].cards = weak
      h.players[1].cards = ['AH', 'AD']
      const actor = h.players[h.actor]
      const seat = { id: actor.id, level }
      // Make the bot face a raise so folding is possible.
      if (actor.id === h.players[0].id) {
        h.bet = 60
        h.players[0].put = 5
      }
      const a = botAction(h, seat, rand)
      if (a.type !== 'fold') continued++
      if (a.type === 'raise') raised++
    }
    return { continued, raised }
  }
  let seed = 12345
  const rand = (cap) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((cap * seed) / 2 ** 32)
  }
  const easy = count('easy', rand)
  const hard = count('hard', rand)
  assert.ok(easy.continued > hard.continued, `easy ${easy.continued} vs hard ${hard.continued}`)
  assert.ok(easy.raised <= hard.raised)
})

test('Hard folds more of its weak hands and raises more of its strong hands', () => {
  const trials = 300
  let seed = 99
  const rand = (cap) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((cap * seed) / 2 ** 32)
  }
  const strong = ['AH', 'AD']
  const raises = (level) => {
    let n = 0
    for (let i = 0; i < trials; i++) {
      const r = room([1000, 1000], {}, [level, level])
      const h = start(r, () => 0)
      h.players[0].cards = strong
      h.players[1].cards = ['7C', '2D']
      const seat = { id: h.players[h.actor].id, level }
      if (botAction(h, seat, rand).type === 'raise') n++
    }
    return n
  }
  const easy = raises('easy')
  const hard = raises('hard')
  assert.ok(hard > easy, `hard raises ${hard}, easy raises ${easy}`)
})

test('Every tier only ever returns a legal action', () => {
  let seed = 7
  const rand = (cap) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((cap * seed) / 2 ** 32)
  }
  for (const level of BOT_LEVELS)
    for (let trial = 0; trial < 60; trial++) {
      const r = room(
        Array.from({ length: 4 }, () => 40 + rand(600)),
        { game: ['nlh', 'plo', 'hilo'][trial % 3] },
        [level, level, level, level],
      )
      const pool = r.seats.reduce((s, p) => s + p.stack, 0)
      const h = start(r, rand)
      let guard = 0
      while (!h.done && guard++ < 40) {
        const seat = seatOf(r, h)
        const a = botAction(h, seat, rand)
        assert.ok(['fold', 'call', 'raise'].includes(a.type), 'bad type ' + a.type)
        assert.equal(a.number, h.number)
        assert.equal(a.turn, h.turn)
        const l = limits(h)
        if (a.type === 'raise')
          assert.ok(
            l.raise && Number.isSafeInteger(a.amount) && a.amount >= l.min && a.amount <= l.max,
            level + ' raised ' + a.amount + ' outside ' + l.min + '..' + l.max,
          )
        act(r, h.players[h.actor].id, a)
      }
      assert.equal(h.done, true)
      assert.equal(
        r.seats.reduce((s, p) => s + p.stack, 0),
        pool,
        'chips must be conserved',
      )
    }
})

test('A bot never acts out of turn or on a stale turn', () => {
  const r = room([1000, 1000, 1000], {}, ['hard', 'hard', 'hard'])
  const h = start(r, () => 0)
  const notActor = h.players.find((p, i) => i !== h.actor)
  const seat = r.seats.find((s) => s.id === notActor.id)
  // The engine rejects a bot action from the wrong seat just like a human's.
  const a = botAction(h, seat, zero)
  assert.throws(() => act(r, notActor.id, a), /turn has passed/)
  // A stale turn number is rejected too.
  const actorSeat = seatOf(r, h)
  assert.throws(
    () => act(r, h.players[h.actor].id, { ...botAction(h, actorSeat, zero), turn: h.turn - 1 }),
    /turn has passed/,
  )
})

test('Bots are fair in a full hand: the deal stays 52 unique cards', () => {
  const r = room([500, 500, 500, 500], {}, ['easy', 'medium', 'hard', 'hard'])
  const h = start(r, () => 0)
  let guard = 0
  while (!h.done && guard++ < 60) {
    const cards = [...h.players.flatMap((p) => p.cards), ...h.deck, ...h.board, ...h.second]
    assert.equal(cards.length, 52)
    assert.equal(new Set(cards).size, 52)
    assert.ok(cards.every((c) => deck.includes(c)))
    act(r, h.players[h.actor].id, botAction(h, seatOf(r, h), zero))
  }
  assert.equal(h.done, true)
  assert.equal(
    r.seats.reduce((s, p) => s + p.stack, 0),
    2000,
  )
})

// A controlled postflop spot: the bot faces a half-pot bet on the flop.
function flopSpot(level, hole, board) {
  const r = room([1000, 1000], {}, [level, 'medium'])
  const h = start(r, () => 0)
  h.players[0].cards = hole
  h.players[1].cards = ['2C', '3D']
  h.board = board
  h.second = []
  h.stage = 1
  h.actor = 0
  h.turn++
  h.bet = 40
  h.players[0].put = 0
  h.players[1].put = 40
  h.players[0].paid = 20
  h.players[1].paid = 60
  h.step = 40
  h.players[0].acted = null
  h.players[1].acted = 40
  h.deadline = 0
  return { r, h }
}
function rate(level, hole, board, trials = 80) {
  let seed = 31
  const rand = (cap) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((cap * seed) / 2 ** 32)
  }
  const out = { fold: 0, call: 0, raise: 0 }
  for (let i = 0; i < trials; i++) {
    const { r, h } = flopSpot(level, hole, board)
    out[botAction(h, r.seats[0], rand).type]++
  }
  return out
}

test('No tier folds a made monster to a normal bet', () => {
  for (const level of BOT_LEVELS) {
    const out = rate(level, ['AH', 'AD'], ['AS', '9H', '4C'])
    assert.equal(out.fold, 0, level + ' folded a set of aces')
  }
})

test('Easy folds draws and air while hard continues with them', () => {
  const board = ['JH', '2H', '5S']
  const easy = rate('easy', ['KH', 'QH'], board)
  const hard = rate('hard', ['KH', 'QH'], board)
  assert.equal(easy.fold, 80, 'easy never plays a flush draw')
  assert.ok(hard.fold < 20, 'hard continues with a flush draw most of the time')
  // Trash folds at every tier.
  for (const level of BOT_LEVELS) {
    const air = rate(level, ['7C', '5D'], ['AS', '9H', '4C'])
    assert.ok(air.fold > 60, level + ' floated too much air: ' + air.fold)
  }
})

test('Higher tiers raise made hands more often than easy', () => {
  const board = ['AS', '9H', '4C']
  const easy = rate('easy', ['AH', 'AD'], board)
  const hard = rate('hard', ['AH', 'AD'], board)
  assert.ok(hard.raise > easy.raise, `hard raises ${hard.raise}, easy raises ${easy.raise}`)
  assert.ok(easy.call > hard.call, 'easy prefers to call rather than raise')
})
