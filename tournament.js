import { check, start, shuffle, RESULT_MS, SHOWDOWN_MS } from './engine.js'

// All tables in a freezeout share one invite, clock and registration ledger.
// Assign a permanent hand number across the event, including after a move.
export function capacity(r) {
  return r.cfg.field || r.cfg.size
}
export function tableFor(r, id) {
  return r.tables?.find((t) => t.seats.some((p) => p.id === id)) || r.tables?.[0] || r
}
export function activeTables(r) {
  return r.tables || [r]
}
export function running(r) {
  return activeTables(r).some((t) => t.hand && !t.hand.done)
}
export function startEvent(r, now = Date.now()) {
  check(!r.started && r.seats.length >= 2, 'Register at least two players.')
  check(!r.pending.length, 'Resolve waiting requests before dealing.')
  r.started = now
  r.order = shuffle(r.seats.map((s) => s.id))
  r.tables = []
  r.places = []
  r.round = 0
  r.paused = false
  r.pauseAt = 0
  r.ranked = !!(r.cfg.public && r.seats.length >= 4 && r.seats.every((s) => !s.bot))
  rebalance(r)
  dealRound(r, now)
}

export function rebalance(r) {
  check(!running(r), 'All tables must finish their hands before a move.')
  const entrants = r.order.map((id) => r.seats.find((p) => p.id === id)).filter((p) => p?.stack)
  const n = Math.ceil(entrants.length / r.cfg.size)
  check(n && entrants.length >= 2 * n, 'Too few players for this layout.')
  const keep = r.tables.slice(0, n)
  const sizes = Array.from(
    { length: n },
    (_, i) => Math.floor(entrants.length / n) + Number(i < entrants.length % n),
  )
  const placed = new Set()
  const groups = sizes.map((size, i) => {
    const t = keep[i] || { index: i + 1, seats: [], code: r.code }
    const continuing = t.seats.filter((p) => p.stack > 0)
    // Protect a player who just posted the big blind when choosing movers.
    const retained = continuing
      .sort((a, b) => Number(b.pos === t.prevBig) - Number(a.pos === t.prevBig))
      .slice(0, size)
    retained.forEach((p) => placed.add(p.id))
    return { ...t, cfg: r.cfg, started: r.started, seats: retained, champion: null, nextAt: 0 }
  })
  const movers = entrants.filter((p) => !placed.has(p.id))
  for (const [i, t] of groups.entries()) {
    const free = Array.from({ length: r.cfg.size }, (_, j) => j).filter(
      (j) => !t.seats.some((p) => p.pos === j),
    )
    while (t.seats.length < sizes[i]) {
      const p = movers.shift()
      p.pos = free.shift()
      t.seats.push(p)
    }
  }
  r.tables = groups
  r.seats = groups.flatMap((t) => t.seats)
}
export function dealRound(r, now = Date.now()) {
  check(!running(r) && !r.champion, 'Wait for all tables to finish.')
  if (r.round) rebalance(r)
  r.round++
  r.nextAt = 0
  for (const t of r.tables) {
    t.started = r.started
    t.count = r.count
    t.eventRound = r.round
    t.paused = false
    start(t, undefined, now)
    r.count = t.count
  }
}
// Completed tables wait for the rest. Never move a player during a live hand.
export function settleRound(r, now = Date.now()) {
  if (!r.tables || running(r) || r.settled === r.round) return false
  r.settled = r.round
  const lost = r.tables
    .flatMap((t) => t.hand.players.filter((p) => !p.stack))
    .sort((a, b) => a.initial - b.initial || r.order.indexOf(a.id) - r.order.indexOf(b.id))
  let place = r.seats.length
  for (const p of lost) r.places.unshift({ id: p.id, name: p.name, place: place-- })
  const survivors = r.tables.flatMap((t) => t.seats).filter((p) => p.stack)
  if (survivors.length === 1) {
    const p = survivors[0]
    r.champion = p.name
    r.places.unshift({ id: p.id, name: p.name, place: 1 })
    r.nextAt = 0
  } else if (!r.paused) {
    // Give every table the same long result window so players can read each showdown.
    const hold = Math.max(
      ...r.tables.map((t) =>
        t.hand?.done ? Math.max(0, (t.hand.showUntil || 0) - now) : 0,
      ),
      RESULT_MS,
    )
    r.nextAt = now + Math.min(hold, SHOWDOWN_MS + 5000)
  }
  return true
}
export function eventView(r, id) {
  const t = tableFor(r, id)
  const list =
    r.tables?.flatMap((x) =>
      x.seats.map((p) => ({ id: p.id, name: p.name, stack: p.stack, table: x.index })),
    ) || r.seats.map((p) => ({ id: p.id, name: p.name, stack: p.stack }))
  const alive = list.filter((p) => p.stack).sort((a, b) => b.stack - a.stack)
  const count = r.tables?.length || 0
  const next = Math.ceil(alive.length / r.cfg.size)
  return {
    round: r.round || 0,
    capacity: capacity(r),
    registered: r.order?.length || list.length,
    table: t.index,
    tables: count,
    remaining: alive.length,
    ranked: r.ranked,
    entries: alive,
    places: r.places || [],
    waiting: !!(t.hand?.done && running(r)),
    merge: !!(count > next && !running(r) && !r.champion),
    sizes: r.tables?.map((x) => x.seats.length) || [],
    eliminated: !!r.places?.some((p) => p.id === id && p.place > 1),
  }
}
