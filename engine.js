import { randomInt, createHash } from 'node:crypto'

export const deck = Array.from('SHCD', (s) =>
  ['A', 2, 3, 4, 5, 6, 7, 8, 9, 10, 'J', 'Q', 'K'].map((v) => v + s),
).flat()
export function shuffle(cards = deck, rand = randomInt) {
  const a = cards.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
export function check(ok, msg) {
  if (!ok) throw Object.assign(new Error(msg), { expected: true })
}
export const RESULT_MS = 15000
export const STREET_MS = 3000
const total = (arr) => arr.reduce((a, b) => a + b, 0)
const rank = (card) => ({ A: 14, K: 13, Q: 12, J: 11 })[card[0]] || Number(card.slice(0, -1))
const pack = (a) => a.reduce((v, r) => 15 * v + r, 0)
const combos = (a, n) =>
  n === 0
    ? [[]]
    : a.flatMap((x, i) => (a.length - i < n ? [] : combos(a.slice(i + 1), n - 1).map((c) => [x, ...c])))
const names = [
  'High card',
  'Pair',
  'Two pair',
  'Three of a kind',
  'Straight',
  'Flush',
  'Full house',
  'Four of a kind',
  'Straight flush',
]

function score5(cards) {
  const v = cards.map(rank).sort((a, b) => b - a)
  const f = cards.every((c) => c.at(-1) === cards[0].at(-1))
  const m = {}
  for (const x of v) m[x] = (m[x] || 0) + 1
  const t = Object.keys(m)
    .map(Number)
    .sort((a, b) => m[b] - m[a] || b - a)
  const straight = t.length === 5 && (v[0] - v[4] === 4 ? v[0] : v.join() === '14,5,4,3,2' ? 5 : 0)
  const k =
    straight && f
      ? 8
      : m[t[0]] === 4
        ? 7
        : m[t[0]] === 3 && m[t[1]] === 2
          ? 6
          : f
            ? 5
            : straight
              ? 4
              : m[t[0]] === 3
                ? 3
                : m[t[1]] === 2
                  ? 2
                  : m[t[0]] === 2
                    ? 1
                    : 0
  const high = k * 15 ** 5 + pack([...(straight ? [straight] : t), 0, 0, 0, 0].slice(0, 5))
  const lo = v.map((x) => (x === 14 ? 1 : x)).sort((a, b) => b - a)
  const low = lo[0] <= 8 && t.length === 5 ? 15 ** 5 - pack(lo) : 0
  return { high, low, name: names[k] }
}
export function evaluate(cards, board) {
  const sets =
    cards.length === 2
      ? combos([...cards, ...board], 5)
      : combos(cards, 2).flatMap((a) => combos(board, 3).map((b) => a.concat(b)))
  let best = { high: 0 },
    low = 0
  for (const s of sets) {
    const r = score5(s)
    if (r.high > best.high) best = r
    low = Math.max(low, r.low)
  }
  return { ...best, low }
}
// Use the same scoring and Omaha card selection as settlement. Never provide
// another player's assessment before their cards are public.
export function handName(hole, board, game) {
  if (!hole.every(Boolean) || board.length < 3) return ''
  const { high, low, name } = evaluate(hole, board)
  const rank = Math.floor(high / 15 ** 4) % 15
  const other = Math.floor(high / 15 ** 3) % 15
  const labels = ['', '', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
  const a = labels[rank]
  const plural = (n) =>
    [
      '',
      '',
      'twos',
      'threes',
      'fours',
      'fives',
      'sixes',
      'sevens',
      'eights',
      'nines',
      'tens',
      'jacks',
      'queens',
      'kings',
      'aces',
    ][n]
  const title =
    {
      Pair: 'Pair of ' + plural(rank),
      'Two pair': 'Two pair · ' + plural(rank) + ' & ' + plural(other),
      'Three of a kind': 'Three of a kind · ' + plural(rank),
      'Four of a kind': 'Four of a kind · ' + plural(rank),
      'High card': 'High card · ' + a,
      'Straight flush': rank === 14 ? 'Royal flush' : 'Straight flush',
      'Full house': 'Full house · ' + plural(rank) + ' over ' + plural(other),
      Straight: 'Straight · ' + a + ' high',
      Flush: 'Flush · ' + a + ' high',
    }[name] || name
  return title + (game === 'hilo' && low ? ' · ' + Math.floor((15 ** 5 - low) / 15 ** 4) + ' low' : '')
}
export function pot(h) {
  return total(h.players.map((p) => p.paid))
}
const standing = (h) => h.players.filter((p) => !p.fold)
const active = (h) => standing(h).filter((p) => p.stack)
function move(p, n) {
  const amount = Math.min(p.stack, n)
  p.stack -= amount
  p.put += amount
  p.paid += amount
  return amount
}
function note(h, text) {
  h.events.push({ text, board: [...h.board], second: [...h.second], pot: pot(h) })
}
const cardSet = new Set(deck)
const chips = (n) => Number.isSafeInteger(n) && n >= 0

// Recover the exact remaining draw order at the end of the hole-card deal.
// Two boards draw alternately by street. A shared prefix was drawn only once.
export function dealHash(h) {
  const shared = h.shared ?? 0
  const order = []
  if (
    ![0, 3, 4].includes(shared) ||
    shared > h.second.length ||
    ![0, 3, 4, 5].includes(h.board.length) ||
    (h.second.length && h.second.length !== h.board.length) ||
    h.second.slice(0, shared).some((v, i) => v !== h.board[i])
  )
    throw Error('Board integrity error')
  for (const [from, to] of [
    [0, 3],
    [3, 4],
    [4, 5],
  ]) {
    order.push(...h.board.slice(from, to))
    if (from >= shared) order.push(...h.second.slice(from, to))
  }
  order.push(...h.deck)
  const cards = [...order, ...h.players.flatMap((p) => p.cards)]
  if (
    cards.length !== 52 ||
    new Set(cards).size !== 52 ||
    cards.some((c) => !cardSet.has(c)) ||
    h.players.some((p) => p.cards.length !== (h.game === 'nlh' ? 2 : 4))
  )
    throw Error('Deck integrity error')
  const seats = h.players.map((p) => [p.id, p.pos, p.initial, p.cards])
  return createHash('sha256')
    .update(JSON.stringify([h.number, h.game, h.dealer, h.sb, h.bb, seats, order]))
    .digest('hex')
}

// Kept on the server table, never in a hand view, replay or client request.
export function verifyDeal(t) {
  const h = t.hand
  if (!h) return
  if (dealHash(h) !== t.dealHash) throw Error('Deal integrity error')
  if (
    h.players.length < 2 ||
    h.players.length > 10 ||
    new Set(h.players.map((p) => p.id)).size !== h.players.length
  )
    throw Error('Seat integrity error')
  let initial = 0,
    current = 0
  for (const p of h.players) {
    if (
      ![p.initial, p.paid, p.put, p.stack].every(chips) ||
      p.put > p.paid ||
      p.paid > p.initial ||
      (!h.done &&
        (p.stack + p.paid !== p.initial || t.seats.find((s) => s.id === p.id)?.stack !== p.initial))
    )
      throw Error('Player balance error')
    initial += p.initial
    current += p.stack + (h.done ? 0 : p.paid)
  }
  if (!chips(initial) || current !== initial) throw Error('Pot integrity error')
}

export function start(r, rand = randomInt, now = Date.now()) {
  check(!r.hand || r.hand.done, 'A hand is already running.')
  const players = r.seats
    .filter((p) => p.stack > 0 && (!p.away || r.cfg.tourney))
    .sort((a, b) => a.pos - b.pos)
    .map((p) => ({
      id: p.id,
      name: p.name,
      pos: p.pos,
      stack: p.stack,
      initial: p.stack,
      fold: false,
      paid: 0,
      put: 0,
      cards: [],
      acted: null,
      last: '',
    }))
  const n = players.length,
    c = r.cfg
  check(n >= 2, 'At least two players with chips must be seated.')
  check(!r.closed, 'This table is closed.')
  r.started ||= now
  const level = c.tourney ? Math.min(15, Math.floor((now - r.started) / (60000 * c.level))) : 0
  const sb = c.sb * 2 ** level,
    bb = c.bb * 2 ** level
  const next = players.findIndex((p) => p.pos > r.button)
  let d = r.button == null ? rand(n) : Math.max(0, next)
  if (n === 2 && players[1 - d].pos === r.prevBig) d = 1 - d
  const s = n === 2 ? d : (d + 1) % n,
    b = (s + 1) % n
  r.prevBig = players[b].pos
  r.button = players[d].pos
  const h = (r.hand = {
    players,
    number: ++r.count,
    deck: shuffle(deck, rand),
    events: [],
    stage: 0,
    board: [],
    second: [],
    dealer: d,
    small: s,
    big: b,
    bb,
    sb,
    level,
    bet: bb,
    step: bb,
    turn: 0,
    done: false,
    game: c.game,
    results: [],
    street: 'Preflop',
    start: now,
  })
  r.nextAt = 0
  for (const p of players) {
    if (c.ante) move(p, c.ante)
    p.put = 0
  }
  if (c.ante) note(h, `Ante · ${c.ante} each`)
  for (let i = 0; i < (c.game === 'nlh' ? 2 : 4); i++)
    for (let j = 1; j <= n; j++) players[(d + j) % n].cards.push(h.deck.pop())
  r.dealHash = dealHash(h)
  h.bomb = c.bomb > 0 && (r.eventRound || h.number) % c.bomb === 0
  let last = b
  if (h.bomb) {
    for (const p of players) move(p, bb)
    note(h, `Bomb pot · ${bb} each`)
    street(r)
    last = d
  } else {
    for (const [i, a] of [
      [s, sb],
      [b, bb],
    ]) {
      const p = players[i]
      move(p, a)
      p.last = i === s ? 'SB' : 'BB'
      note(h, `${p.name} · ${p.last} ${p.put}`)
    }
    if (c.straddle && n > 2) {
      last = (b + 1) % n
      const p = players[last]
      move(p, 2 * bb)
      h.step = h.bet = 2 * bb
      p.last = 'Straddle'
      note(h, `${p.name} · Straddle ${p.put}`)
    }
  }
  advance(r, last, now)
  return h
}
function street(r) {
  const h = r.hand
  h.stage++
  h.street = ['Preflop', 'Flop', 'Turn', 'River'][h.stage]
  h.board.push(...h.deck.splice(0, h.stage === 1 ? 3 : 1))
  if (r.cfg.double || h.twice) h.second.push(...h.deck.splice(0, h.stage === 1 ? 3 : 1))
  h.step = h.bb
  h.bet = 0
  for (const p of h.players) {
    p.put = 0
    p.acted = null
    if (!p.fold) p.last = ''
  }
  note(h, h.street)
}
function advance(r, index, now) {
  const h = r.hand
  while (standing(h).length > 1) {
    const count = active(h).length
    for (let j = 1; j <= h.players.length; j++) {
      const i = (index + j) % h.players.length,
        p = h.players[i]
      const owe = count < 2 ? Math.max(...standing(h).map((o) => o.put)) : h.bet
      if (!p.fold && p.stack && (p.put < owe || (count >= 2 && p.acted === null))) {
        h.actor = i
        h.turn++
        h.deadline = r.cfg.clock ? now + 1000 * r.cfg.clock : 0
        h.botAt = now + 900 + randomInt(650)
        h.usedBank = false
        if (count < 2) h.bet = owe
        return
      }
    }
    if (h.stage === 3) break
    if (!count || count === 1) {
      if (r.cfg.twice && !h.asked && !r.cfg.double && !r.cfg.tourney) {
        h.asked = true
        h.vote = standing(h)
          .filter((p) => !r.seats.find((s) => s.id === p.id).bot)
          .map((p) => p.id)
        if (h.vote.length) {
          h.deadline = now + 15000
          h.turn++
          h.actor = -1
          note(h, 'Run the remaining streets twice?')
          return
        }
      }
      if (r.cfg.paced) return beginRunout(h, now)
    }
    street(r)
    index = h.dealer
  }
  finish(r, now)
}
// Betting is closed. Only the server timer can draw the next street.
function beginRunout(h, now) {
  h.actor = -1
  h.deadline = 0
  h.runoutAt = now + STREET_MS
  h.turn++
  note(h, 'All in · cards up')
}
export function revealStreet(r, now = Date.now()) {
  const h = r.hand
  check(h?.runoutAt && !h.done && now >= h.runoutAt, 'Runout is not due.')
  street(r)
  if (h.stage === 3) {
    delete h.runoutAt
    finish(r, now)
  } else h.runoutAt = now + STREET_MS
}
export function vote(r, id, yes, now = Date.now()) {
  const h = r.hand
  check(h?.vote?.includes(id), 'Voting has ended.')
  h.vote = h.vote.filter((v) => v !== id)
  if (!yes || now >= h.deadline) h.vote = []
  if (!h.vote.length) {
    delete h.vote
    h.twice = yes && now < h.deadline
    if (h.twice) {
      h.shared = h.board.length
      h.second = h.board.slice()
    }
    note(h, h.twice ? 'Two runouts agreed' : 'Single runout')
    if (r.cfg.paced) return beginRunout(h, now)
    while (h.stage < 3) street(r)
    finish(r, now)
  }
}
export function limits(h) {
  if (!h || h.done || h.vote || h.runoutAt) return null
  const p = h.players[h.actor],
    owed = h.bet - p.put
  const min = h.bet < h.bb ? h.bb : h.bet + h.step
  const max = Math.min(
    p.stack + p.put,
    h.game === 'nlh' ? Infinity : Math.max(h.bb, h.bet + pot(h) + owed),
  )
  const raise =
    max > h.bet &&
    active(h).length >= 2 &&
    (p.acted === null || h.bet - p.acted >= h.step) &&
    (max >= min || max === p.stack + p.put)
  return {
    call: Math.min(owed, p.stack),
    min: Math.min(min, max),
    max,
    raise,
    allIn: max === p.stack + p.put,
  }
}
export function act(r, id, a, now = Date.now()) {
  const h = r.hand
  check(
    h &&
      !h.done &&
      !h.vote &&
      !h.runoutAt &&
      h.players[h.actor].id === id &&
      a.number === h.number &&
      a.turn === h.turn,
    'That turn has passed.',
  )
  const p = h.players[h.actor],
    l = limits(h)
  if (a.type === 'bank') {
    const s = r.seats.find((s) => s.id === id)
    check(h.deadline && !h.usedBank && s.bank > 0, 'No time bank left.')
    h.usedBank = true
    h.deadline += s.bank * 1000
    s.bank = 0
    note(h, `${p.name} used their time bank`)
    return
  }
  if (a.type === 'fold') {
    p.fold = true
    p.last = 'Fold'
  } else if (a.type === 'call') {
    move(p, l.call)
    p.last = l.call ? `Call ${l.call}` : 'Check'
  } else if (a.type === 'raise') {
    const v = a.amount
    check(l.raise && Number.isSafeInteger(v) && v >= l.min && v <= l.max, 'Invalid raise amount.')
    p.last = `${h.bet ? 'Raise to' : 'Bet'} ${v}`
    move(p, v - p.put)
    h.step = Math.max(h.step, v - h.bet)
    h.bet = v
    if (h.stage === 3) h.riverAggressor = p.id
  } else check(false, 'Unknown action.')
  p.acted = h.bet
  if (!p.stack) p.last += ' · All in'
  note(h, p.name + ' · ' + p.last)
  advance(r, h.actor, now)
}
function finish(r, now) {
  const h = r.hand,
    live = standing(h),
    players = h.players
  const allIn = live.some((p) => !p.stack)
  const boards = [h.board, ...(r.cfg.double || h.twice ? [h.second] : [])]
  const scores =
    live.length > 1 ? boards.map((b) => new Map(live.map((p) => [p, evaluate(p.cards, b)]))) : []
  const levels = [...new Set(players.map((p) => p.paid))].sort((a, b) => a - b)
  const order = players.slice(h.dealer + 1).concat(players.slice(0, h.dealer + 1))
  function pay(winners, n, label, refund = false) {
    if (!n) return
    let spare = n % winners.length
    for (const p of order.filter((x) => winners.includes(x))) {
      const amount = Math.floor(n / winners.length) + (spare-- > 0 ? 1 : 0)
      if (!amount) continue
      p.stack += amount
      h.results.push({ id: p.id, name: p.name, amount, label, refund })
      note(h, `${p.name} +${amount} · ${label}`)
    }
  }
  let prev = 0
  for (const end of levels) {
    const involved = players.filter((p) => p.paid >= end)
    const eligible = involved.filter((p) => !p.fold)
    const amount = (end - prev) * involved.length
    const side = prev ? 'Side pot' : 'Main pot'
    prev = end
    if (involved.length === 1) {
      pay(involved, amount, 'Returned', true)
      continue
    }
    if (eligible.length <= 1) {
      pay(eligible.length ? eligible : live, amount, side)
      continue
    }
    scores.forEach((m, idx) => {
      const part = scores.length === 1 ? amount : Math.floor((amount + 1 - idx) / 2)
      const best = (k) =>
        eligible.filter((p) => m.get(p)[k] === Math.max(...eligible.map((q) => m.get(q)[k])))
      const high = best('high'),
        low = best('low')
      const lowShare = h.game === 'hilo' && m.get(low[0]).low ? Math.floor(part / 2) : 0
      const prefix = side + (scores.length > 1 ? ' ' + (idx + 1) : '') + ' · '
      pay(
        high,
        part - lowShare,
        prefix + handName(high[0].cards, boards[idx], h.game === 'hilo' ? 'plo' : h.game),
      )
      pay(low, lowShare, prefix + 'Low')
    })
  }
  if (r.cfg.bounty && h.game === 'nlh' && live.length > 1) {
    const winner = live.find(
      (p) =>
        p.cards.map(rank).sort().join() === '2,7' && h.results.some((w) => w.id === p.id && !w.refund),
    )
    if (winner) {
      let bounty = 0
      for (const p of players)
        if (p !== winner) {
          const gift = Math.min(p.stack, h.bb)
          p.stack -= gift
          bounty += gift
        }
      pay([winner], bounty, '7-2 bounty')
    }
  }
  if (total(players.map((p) => p.stack)) !== total(players.map((p) => p.initial)))
    throw Error('Balance error')
  h.done = true
  h.showdown = live.length > 1
  // All live hands at an all-in showdown. Otherwise the final aggressor
  // (first live seat after the button on a checked river) and each pot winner table.
  const first = h.riverAggressor || order.find((p) => !p.fold)?.id
  for (const p of players) {
    if (p.fold) p.disclosure = 'mucked'
    else if (
      h.showdown &&
      (allIn || p.id === first || h.results.some((w) => w.id === p.id && !w.refund))
    )
      p.disclosure = 'required'
    else p.disclosure = 'hidden'
  }
  h.showUntil = now + RESULT_MS
  h.deadline = 0
  h.end = now
  h.street = h.showdown ? 'Showdown' : 'Result'
  for (const p of players) {
    const seat = r.seats.find((s) => s.id === p.id)
    seat.stack = p.stack
    if ((r.eventRound || h.number) % 10 === 0) seat.bank = r.cfg.bank
  }
  if (r.cfg.tourney && r.seats.filter((p) => p.stack > 0).length <= 1)
    r.champion = r.seats.find((p) => p.stack > 0).name
  if (r.cfg.auto && !r.champion && !r.paused) r.nextAt = h.showUntil
}
export function botAction(h) {
  const l = limits(h),
    v = randomInt(100)
  const type = l.call && v < 16 ? 'fold' : l.raise && v > 87 && h.bet <= h.bb * 4 ? 'raise' : 'call'
  return { type, number: h.number, turn: h.turn, amount: l.min }
}
// Projection is the only way a hand leaves the server. Never expose deck order.
export function disclose(h, id, number, show) {
  const p = h?.players.find((p) => p.id === id)
  check(
    h?.done && number === h.number && p?.disclosure === 'hidden' && typeof show === 'boolean',
    'This hand cannot be shown or mucked.',
  )
  p.disclosure = show ? 'shown' : 'mucked'
  note(h, p.name + (show ? ' showed their hand' : ' mucked'))
}

function currentHand(h, id) {
  if (h.done || h.runoutAt || h.board.length < 3) return
  const p = h.players.find((p) => p.id === id && !p.fold)
  if (!p) return
  return [h.board, ...(h.second.length ? [h.second] : [])].map((b) => handName(p.cards, b, h.game))
}
export function view(h, id) {
  if (!h) return null
  const { deck, botAt, players, ...pub } = h
  return {
    ...pub,
    pot: pot(h),
    made: currentHand(h, id),
    limits: limits(h),
    players: players.map(({ cards, ...p }) => ({
      ...p,
      cards:
        p.id === id ||
        (h.runoutAt && !p.fold) ||
        (h.done &&
          !p.fold &&
          (p.disclosure === 'required' || p.disclosure === 'shown' || (!p.disclosure && h.showdown)))
          ? cards
          : cards.map(() => null),
    })),
  }
}
