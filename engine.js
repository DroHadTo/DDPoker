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
export const SHOWDOWN_MS = 20000
export const STREET_MS = 5000
export const MIN_HOLD = 5000
export const LEVEL_LIMIT = 40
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
  let best = { high: 0, low: 0, name: '', cards: [] },
    low = 0,
    lowCards = []
  for (const s of sets) {
    const r = score5(s)
    if (r.high > best.high) best = { ...r, cards: s }
    if (r.low > low) {
      low = r.low
      lowCards = s
    }
  }
  return { high: best.high, name: best.name, low, cards: best.cards, lowCards }
}
const plural = [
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
]
const single = [
  '',
  '',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Jack',
  'Queen',
  'King',
  'Ace',
]
const short = ['', '', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
function title(name, rank, other) {
  return (
    {
      Pair: 'Pair of ' + plural[rank],
      'Two pair': 'Two pair · ' + plural[rank] + ' & ' + plural[other],
      'Three of a kind': 'Three of a kind · ' + plural[rank],
      'Four of a kind': 'Four of a kind · ' + plural[rank],
      'High card': 'High card · ' + short[rank],
      'Straight flush': rank === 14 ? 'Royal flush' : 'Straight flush · ' + short[rank] + ' high',
      'Full house': 'Full house · ' + plural[rank] + ' over ' + plural[other],
      Straight: 'Straight · ' + short[rank] + ' high',
      Flush: 'Flush · ' + short[rank] + ' high',
    }[name] || name
  )
}
// Use the same scoring and Omaha card selection as settlement. Never provide
// another player's assessment before their cards are public.
export function handName(hole, board, game) {
  if (!hole.every(Boolean) || board.length < 3) return ''
  const { high, low, name } = evaluate(hole, board)
  const rank = Math.floor(high / 15 ** 4) % 15
  const other = Math.floor(high / 15 ** 3) % 15
  const lowRank = low ? Math.floor((15 ** 5 - low) / 15 ** 4) : 0
  const hi = title(name, rank, other)
  // In Hi/Lo a wheel high hand and its low read the same; name it once.
  if (game !== 'hilo' || !lowRank) return hi
  if (lowRank === rank && ['Straight flush', 'Straight'].includes(name))
    return hi.split(' · ')[0] + ' · ' + short[lowRank] + ' low'
  return hi + ' · ' + short[lowRank] + ' low'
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

// A level ends when its time or its hand count runs out, whichever comes first.
// The last level has no bound of its own and repeats until the game ends.
export function schedule(c) {
  const list = Array.isArray(c?.schedule) ? c.schedule : []
  return list.length
    ? list.map((l) => ({
        sb: l.sb,
        bb: l.bb,
        ante: l.ante || 0,
        minutes: l.minutes || 0,
        hands: l.hands || 0,
      }))
    : null
}
function legacyLevel(r, now) {
  return r.cfg.tourney
    ? Math.min(
        LEVEL_LIMIT - 1,
        Math.floor(Math.max(0, now - (r.started || now)) / (60000 * Math.max(1, r.cfg.level || 1))),
      )
    : 0
}
// Blinds only change when a hand is dealt, so the level is advanced at each deal
// and the clock simply reports the mark it reached.
const dealt = (r) => r.count || 0
export function advanceLevel(r, now = Date.now()) {
  const list = schedule(r.cfg)
  if (!list) return
  r.started ||= now
  const hands = dealt(r)
  if (!r.level) r.level = { i: 0, at: r.started, hands }
  const mark = r.level
  for (let guard = 0; guard < list.length && mark.i < list.length - 1; guard++) {
    const l = list[mark.i]
    const overTime = l.minutes > 0 && now - mark.at >= l.minutes * 60000
    const overHands = l.hands > 0 && hands - mark.hands >= l.hands
    if (!overTime && !overHands) break
    r.level = { i: mark.i + 1, at: now, hands }
  }
}
export function levelAt(r, now = Date.now()) {
  const c = r.cfg,
    list = schedule(c)
  if (!list) {
    const level = legacyLevel(r, now)
    return { level, sb: c.sb * 2 ** level, bb: c.bb * 2 ** level, ante: c.ante || 0, levels: 0 }
  }
  const mark = r.level || { i: 0, at: r.started || now, hands: dealt(r) }
  const hands = dealt(r)
  const i = Math.min(mark.i, list.length - 1),
    l = list[i]
  const next = list[i + 1]
  return {
    level: i,
    sb: l.sb,
    bb: l.bb,
    ante: l.ante,
    levels: list.length,
    since: mark.at,
    hands: l.hands ? Math.max(0, l.hands - (hands - mark.hands)) : 0,
    left: l.minutes ? Math.max(0, l.minutes * 60000 - (now - mark.at)) : 0,
    next: next
      ? {
          sb: next.sb,
          bb: next.bb,
          ante: next.ante,
          minutes: next.minutes,
          hands: next.hands,
        }
      : null,
  }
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
  advanceLevel(r, now)
  const { level, sb, bb, ante } = levelAt(r, now)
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
    ante,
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
  if (ante)
    for (const p of players) {
      move(p, ante)
      p.put = 0
    }
  if (ante) note(h, `Ante · ${ante} each`)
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
  // The host can opt in to tabling every showdown hand instead.
  const first = h.riverAggressor || order.find((p) => !p.fold)?.id
  for (const p of players) {
    if (p.fold) p.disclosure = 'mucked'
    else if (
      h.showdown &&
      (allIn || r.cfg.reveal || p.id === first || h.results.some((w) => w.id === p.id && !w.refund))
    )
      p.disclosure = 'required'
    else p.disclosure = 'hidden'
  }
  const hold = Math.max(
    MIN_HOLD / 1000,
    Math.min(120, r.cfg.hold || (h.showdown ? SHOWDOWN_MS : RESULT_MS) / 1000),
  )
  h.showUntil = now + hold * 1000
  h.deadline = 0
  h.end = now
  h.street = h.showdown ? 'Showdown' : 'Result'
  // Keep a compact recap on the table so the hand stays reviewable after the next deal.
  // Cards stay in server state; recapView() decides what each viewer may see.
  const recap = (h.recap = {
    number: h.number,
    game: h.game,
    street: h.street,
    showdown: h.showdown,
    board: [...h.board],
    second: [...h.second],
    pot: pot(h),
    end: now,
    players: players.map((p) => ({
      id: p.id,
      name: p.name,
      cards: [...p.cards],
      public: !p.fold && ['required', 'shown'].includes(p.disclosure),
      fold: p.fold,
      delta: p.stack - p.initial,
    })),
    results: h.results.map((w) => ({ ...w })),
    events: h.events.slice(-80).map((e) => ({ text: e.text, pot: e.pot })),
  })
  r.recap = recap
  for (const p of players) {
    const seat = r.seats.find((s) => s.id === p.id)
    seat.stack = p.stack
    if ((r.eventRound || h.number) % 10 === 0) seat.bank = r.cfg.bank
  }
  if (r.cfg.tourney && r.seats.filter((p) => p.stack > 0).length <= 1)
    r.champion = r.seats.find((p) => p.stack > 0).name
  if (r.cfg.auto && !r.champion && !r.paused) r.nextAt = h.showUntil
}
// Bots read a restricted view: their own hole cards plus public table state.
// Opponent hole cards and the undealt deck are never part of this projection.
export function botView(h, index) {
  const me = h.players[index]
  return {
    hole: me.cards,
    board: h.board,
    second: h.second,
    stage: h.stage,
    game: h.game,
    number: h.number,
    turn: h.turn,
    bb: h.bb,
    sb: h.sb,
    bet: h.bet,
    step: h.step,
    pot: pot(h),
    dealer: h.dealer,
    small: h.small,
    big: h.big,
    index,
    limits: limits(h),
    players: h.players.map((p, i) => ({
      index: i,
      fold: p.fold,
      stack: p.stack,
      put: p.put,
      paid: p.paid,
      last: p.last,
    })),
  }
}

export const BOT_LEVELS = ['easy', 'medium', 'hard']
// A bot without a stored level plays at the default, so older tables keep working.
export function botLevel(v) {
  return BOT_LEVELS.includes(v) ? v : 'medium'
}
// sims 0 means the bot reads only the category of its made hand, which is the
// cheap, exploitable style of the easy tier. Higher tiers simulate more runouts.
const BOT_TUNING = {
  easy: { sims: 0, open: 0.3, call: 0.2, raise: 0.16, bluff: 0.02, odds: 0.14, position: 0, draw: 0.15, aggr: 0.6 },
  medium: { sims: 36, open: 0.42, call: 0.28, raise: 0.42, bluff: 0.07, odds: 0.05, position: 0.08, draw: 0.55, aggr: 1 },
  hard: { sims: 72, open: 0.5, call: 0.32, raise: 0.62, bluff: 0.15, odds: 0, position: 0.12, draw: 0.85, aggr: 1.4 },
}
// A rough equity for each made-hand category, used by the easy tier. The values
// assume the hand is already made, so a set or better always continues.
const CATEGORY_EQ = [0.16, 0.32, 0.48, 0.66, 0.72, 0.78, 0.86, 0.94, 0.98]
const RANK_VALUE = { A: 14, K: 13, Q: 12, J: 11 }
const rankValue = (c) => RANK_VALUE[c[0]] || Number(c.slice(0, -1))
const categoryOf = (high) => Math.floor(high / 15 ** 5)

// Chen-formula preflop strength, normalised to 0..1. A well-known public heuristic.
function chenScore(cards) {
  const [a, b] = cards
  const hi = Math.max(rankValue(a), rankValue(b))
  const lo = Math.min(rankValue(a), rankValue(b))
  let s = hi === 14 ? 10 : hi === 13 ? 8 : hi === 12 ? 7 : hi === 11 ? 6 : hi / 2
  if (rankValue(a) === rankValue(b)) s = Math.max(5, s * 2)
  if (a.at(-1) === b.at(-1)) s += 2
  const gap = hi - lo - 1
  s -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5
  if (gap <= 1 && hi < 12) s += 1
  return Math.max(0, Math.min(20, Math.ceil(s))) / 20
}
// Omaha has four hole cards, so take the best two-card Chen score and reward suits.
function preflopScore(hole) {
  if (hole.length === 2) return chenScore(hole)
  let best = 0
  for (let i = 0; i < hole.length; i++)
    for (let j = i + 1; j < hole.length; j++) best = Math.max(best, chenScore([hole[i], hole[j]]))
  const suits = new Set(hole.map((c) => c.at(-1)))
  return Math.min(1, best + (suits.size === 1 ? 0.06 : 0))
}
// Flush and open-ended straight draws from the bot's own cards plus the board.
function drawOuts(hole, board) {
  const cards = [...hole, ...board]
  const suits = new Map()
  for (const c of cards) suits.set(c.at(-1), (suits.get(c.at(-1)) || 0) + 1)
  const flushDraw = [...suits.values()].some((n) => n === 4)
  const ranks = new Set(cards.map(rankValue))
  if (ranks.has(14)) ranks.add(1)
  let openEnded = false
  for (const r of ranks) {
    let run = 0
    for (let k = 0; k < 5; k++) if (ranks.has(r + k)) run++
    if (run >= 4) openEnded = true
  }
  return { flushDraw, openEnded, draw: flushDraw || openEnded }
}
function botEquity(v, trials, rand) {
  const hole = v.hole,
    board = v.board,
    holeCount = hole.length
  const known = new Set([...hole, ...board, ...v.second])
  const pool = deck.filter((c) => !known.has(c))
  const opponents = Math.max(1, v.players.filter((p) => p.index !== v.index && !p.fold).length)
  const need = 5 - board.length
  let total = 0
  for (let t = 0; t < trials; t++) {
    const draw = pool.slice()
    const take = need + opponents * holeCount
    for (let i = 0; i < take; i++) {
      const j = i + rand(draw.length - i)
      ;[draw[i], draw[j]] = [draw[j], draw[i]]
    }
    const runout = board.concat(draw.slice(0, need))
    const mine = evaluate(hole, runout)
    let hiBest = mine.high,
      hiCount = 1,
      hiAlive = true
    let loBest = mine.low,
      loCount = 1,
      loAlive = true
    for (let o = 0; o < opponents; o++) {
      const other = evaluate(draw.slice(need + o * holeCount, need + (o + 1) * holeCount), runout)
      if (other.high > hiBest) {
        hiBest = other.high
        hiCount = 1
        hiAlive = false
      } else if (other.high === hiBest) hiCount++
      if (v.game === 'hilo') {
        if (other.low > loBest) {
          loBest = other.low
          loCount = 1
          loAlive = false
        } else if (other.low === loBest) loCount++
      }
    }
    const highShare = hiAlive ? 1 / hiCount : 0
    if (v.game !== 'hilo') total += highShare
    else if (!loBest) total += highShare
    else total += 0.5 * highShare + 0.5 * (loAlive ? 1 / loCount : 0)
  }
  return total / trials
}
function equityOf(v, level, tuning, rand) {
  const opponents = Math.max(1, v.players.filter((p) => p.index !== v.index && !p.fold).length)
  if (!tuning.sims) {
    const { high } = evaluate(v.hole, v.board)
    // A made hand keeps most of its value against one caller; weak holdings fall
    // off faster as more opponents stay in. Cheap, but never folds a monster.
    const base = CATEGORY_EQ[categoryOf(high)] ?? 0.3
    const penalty = base >= 0.62 ? 0.03 : 0.07
    return Math.max(0.04, base * (1 - penalty * (opponents - 1)))
  }
  return botEquity(v, tuning.sims, rand)
}
// Postflop action order, so the bot knows how many players still act behind it.
function actionOrder(v) {
  const n = v.players.length
  const start = v.stage === 0 ? (v.big + 1) % n : (v.dealer + 1) % n
  const order = []
  for (let j = 0; j < n; j++) {
    const i = (start + j) % n
    if (!v.players[i].fold && v.players[i].stack) order.push(i)
  }
  return order
}
function betSize(v, l, frac) {
  const pot = v.pot + l.call
  const raw = v.bet + Math.max(v.bb, Math.round((pot * frac) / v.bb) * v.bb)
  return Math.max(l.min, Math.min(l.max, raw))
}
export function botAction(h, seat, rand = randomInt) {
  const index = h.players.findIndex((p) => p.id === seat?.id)
  if (index < 0) return { type: 'call', number: h.number, turn: h.turn }
  const v = botView(h, index),
    l = v.limits,
    tuning = BOT_TUNING[botLevel(seat?.level)]
  const action = (type, amount) => ({ type, amount, number: v.number, turn: v.turn })
  const check = () => action('call')
  if (!l) return check()
  const owed = l.call
  const order = actionOrder(v)
  const behind = order.slice(order.indexOf(v.index) + 1).length
  const late = behind === 0
  if (v.stage === 0) {
    const strength = preflopScore(v.hole)
    // Position loosens the requirement for the tiers that track it at all.
    const loosen = tuning.position * (late ? 1 : behind === 1 ? 0.5 : 0)
    const open = Math.max(0.1, tuning.open - loosen)
    const call = Math.max(0.05, tuning.call - loosen)
    const allInCall = owed >= v.players[v.index].stack
    if (!owed) return strength >= open && l.raise && rand(100) < tuning.raise * 100
      ? action('raise', betSize(v, l, 0.6))
      : check()
    if (strength >= open + 0.12 && l.raise) {
      if (rand(100) < tuning.raise * 100) return action('raise', betSize(v, l, 0.7))
      return check()
    }
    if (strength >= call && !(allInCall && strength < open)) return check()
    // Easy calls too much with weak hands; the tighter tiers fold.
    if (botLevel(seat?.level) === 'easy' && rand(100) < 22) return check()
    return action('fold')
  }
  const equity = equityOf(v, botLevel(seat?.level), tuning, rand)
  const potOdds = owed > 0 ? owed / (v.pot + owed) : 0
  const draw = drawOuts(v.hole, v.board).draw
  const strong = equity > 0.62,
    decent = equity > 0.45
  const bluffScale = 1 / Math.max(1, order.length - 1)
  if (!owed) {
    if (strong && l.raise && rand(100) < tuning.raise * 100) return action('raise', betSize(v, l, 0.7))
    if (decent && l.raise && rand(100) < tuning.raise * 55) return action('raise', betSize(v, l, 0.5))
    if (draw && l.raise && rand(100) < tuning.draw * 55) return action('raise', betSize(v, l, 0.55))
    // A bluff needs real aggression behind it and cannot be a pure air float.
    if (equity < 0.35 && l.raise && rand(100) < tuning.bluff * 100 * bluffScale)
      return action('raise', betSize(v, l, 0.5))
    return check()
  }
  // Facing a bet: the price to continue sets the bar. A monster raises instead.
  const needed = potOdds + tuning.odds
  if (strong && l.raise && rand(100) < tuning.aggr * 45) return action('raise', betSize(v, l, 0.75))
  if (equity >= needed) return check()
  // Draws get implied odds at the tiers that play them.
  if (draw && equity + 0.1 >= needed && rand(100) < tuning.draw * 100) return check()
  return action('fold')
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
  // A late reveal also updates the recap the table keeps after the next deal.
  const recap = h.recap
  const row = recap?.number === h.number && recap.players.find((x) => x.id === id)
  if (row) {
    row.cards = [...p.cards]
    row.public = show
  }
}

function currentHand(h, id) {
  if (h.done || h.runoutAt || h.board.length < 3) return
  const p = h.players.find((p) => p.id === id && !p.fold)
  if (!p) return
  return [h.board, ...(h.second.length ? [h.second] : [])].map((b) => handName(p.cards, b, h.game))
}
// Label a revealed hand with its rank and the exact best five, so a showdown
// explains itself without exposing anything the table cannot already see.
function strength(cards, board, game) {
  const { high, low, name, cards: best, lowCards } = evaluate(cards, board)
  const lowRank = low ? Math.floor((15 ** 5 - low) / 15 ** 4) : 0
  return {
    name: handName(cards, board, game),
    cards: best,
    rank: Math.floor(high / 15 ** 5),
    low: lowRank ? { cards: lowCards, name: short[lowRank] + ' low' } : null,
  }
}
export function view(h, id, recap) {
  if (!h) return null
  // A recap stored on the hand must never ride along in the raw spread.
  const { deck, botAt, players, recap: _stored, ...pub } = h
  const open = (p) =>
    p.id === id ||
    (h.runoutAt && !p.fold) ||
    (h.done &&
      !p.fold &&
      (p.disclosure === 'required' || p.disclosure === 'shown' || (!p.disclosure && h.showdown)))
  return {
    ...pub,
    pot: pot(h),
    made: currentHand(h, id),
    limits: limits(h),
    players: players.map(({ cards, ...p }) => {
      const shown = open(p)
      const hand =
        h.done && shown && h.showdown
          ? [h.board, ...(h.second.length ? [h.second] : [])].map((b) => strength(cards, b, h.game))
          : undefined
      return { ...p, cards: shown ? cards : cards.map(() => null), hand }
    }),
    recap: recap && recap.number !== h.number ? recapView(recap, id) : undefined,
  }
}
// The last-hand recap follows the same disclosure rules as a replay. A viewer
// only receives cards that were tabled, shown, or their own.
export function recapView(recap, id) {
  if (!recap) return null
  return {
    ...recap,
    players: recap.players.map((p) => ({
      ...p,
      cards: p.public || p.id === id ? p.cards : p.cards.map(() => null),
    })),
  }
}
