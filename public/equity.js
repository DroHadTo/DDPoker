// Display only. This worker receives public all-in cards, never the server deck.
// Compact rank masks let us evaluate every remaining flop or turn runout off the UI thread.
const deck = Array.from('SHCD', (s) =>
  ['A', 2, 3, 4, 5, 6, 7, 8, 9, 10, 'J', 'Q', 'K'].map((r) => r + s),
).flat()
const code = (c) => {
  const i = deck.indexOf(c)
  return Math.floor(i / 13) * 16 + (i % 13 === 0 ? 14 : (i % 13) + 1)
}
const numbers = deck.map(code)
function choose(a, k) {
  if (!k) return [[]]
  return a.flatMap((n, i) => choose(a.slice(i + 1), k - 1).map((b) => [n, ...b]))
}
const indexes = [0, 1, 2, 3, 4]
const holdem = choose([...indexes, 5, 6], 5)
const omaha = choose([0, 1, 2, 3], 2).flatMap((pair) =>
  choose(indexes, 3).map((b) => [...pair, ...b.map((i) => i + 4)]),
)
const category = 2 ** 24
// High scores compare first by category, then repeated ranks and kicker bits.
// For eight-or-better the smallest ace-low mask wins.
export function score(pocket, board, hilo) {
  const pool = pocket.concat(board)
  let high = 0,
    low = 0
  for (const set of pocket.length === 2 ? holdem : omaha) {
    let mask = 0,
      pairs = 0,
      trips = 0,
      quads = 0,
      suit = pool[set[0]] >> 4,
      flush = true
    for (let j = 0; j < 5; j++) {
      const card = pool[set[j]],
        bit = 1 << (card & 15)
      if (card >> 4 !== suit) flush = false
      quads |= trips & bit
      trips |= pairs & bit
      pairs |= mask & bit
      mask |= bit
    }
    let value = mask
    if (!pairs) {
      const aceLow = (mask & 16383) | ((mask >> 14) << 1)
      if (hilo && aceLow < 512) low = Math.max(low, 512 - aceLow)
      const straight =
        mask === 16444 ? 5 : mask === 31 << (27 - Math.clz32(mask)) ? 31 - Math.clz32(mask) : 0
      if (straight) value = (flush ? 8 : 4) * category + straight
      else if (flush) value = 5 * category + mask
    } else {
      const first = 31 - Math.clz32(trips || pairs),
        other = pairs ^ (1 << first)
      const kind = quads ? 7 : trips ? (other ? 6 : 3) : other ? 2 : 1
      value = kind * category + first * 262144 + (other ? 31 - Math.clz32(other) : 0) * 16384 + mask
    }
    high = Math.max(high, value)
  }
  return { high, low }
}
export function estimate({ game, board, second = [], hands }) {
  const known = hands.flat().concat(board, second)
  if (hands.length < 2 || known.some((c) => !deck.includes(c)))
    throw Error('All live hands must be revealed')
  const visible = new Set(known.map(code))
  const remaining = numbers.filter((n) => !visible.has(n))
  const pockets = hands.map((cards) => cards.map(code))
  const values = hands.map(() => 0)
  // Deterministic samples keep estimates stable between updates to the same matchup.
  let seed = 1234567
  for (const c of known) seed = Math.imul(seed ^ code(c), 16777619)
  function draw(n) {
    for (let i = 0; i < n; i++) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      const j = i + Math.floor(((seed >>> 0) / 4294967296) * (remaining.length - i))
      const temp = remaining[i]
      remaining[i] = remaining[j]
      remaining[j] = temp
    }
  }
  const exact = board.length >= 3
  let runs = 0
  const evaluate = (cards) => {
    const scores = pockets.map((p) => score(p, cards, game === 'hilo'))
    const high = Math.max(...scores.map((x) => x.high)),
      low = Math.max(...scores.map((x) => x.low))
    const highShare = (low ? 0.5 : 1) / scores.filter((s) => s.high === high).length
    const lowShare = low ? 0.5 / scores.filter((s) => s.low === low).length : 0
    scores.forEach((s, i) => {
      if (s.high === high) values[i] += highShare
      if (low && s.low === low) values[i] += lowShare
    })
    runs++
  }
  // Average each board's marginal equity. Shared cards are removed only once.
  for (const b of second.length ? [board, second] : [board]) {
    const base = b.map(code)
    if (exact) {
      for (const extra of choose(remaining, 5 - base.length)) evaluate(base.concat(extra))
    } else {
      for (let trial = 0; trial < 4000; trial++) {
        draw(5 - base.length)
        evaluate(base.concat(remaining.slice(0, 5 - base.length)))
      }
    }
  }
  return { exact, runs, percent: values.map((n) => (n * 100) / runs) }
}
if (typeof self !== 'undefined' && typeof document === 'undefined') {
  self.onmessage = ({ data }) => self.postMessage({ key: data.key, ...estimate(data) })
}
