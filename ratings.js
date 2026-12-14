import { randomBytes } from 'node:crypto'

// Each ring hand is a finish. A freezeout is scored once, after the last table finishes.
export const resultSchema = `CREATE TABLE IF NOT EXISTS finishes(
 id TEXT,room TEXT, num INTEGER, place INTEGER, field INTEGER, delta INTEGER,
 rating INTEGER, ended INTEGER, PRIMARY KEY(id,room,num));
 CREATE INDEX IF NOT EXISTS player_finishes ON finishes(id,ended DESC);`

export function career() {
  return {
    alias: 'Player ' + randomBytes(5).toString('hex').toUpperCase(),
    rating: 1000,
    peak: 1000,
    games: 0,
    rated: 0,
    firsts: 0,
    events: 0,
    titles: 0,
    bestFinish: 0,
  }
}
export function level(c) {
  return c.rated < 5
    ? 'Provisional'
    : c.rating >= 1350
      ? 'Diamond'
      : c.rating >= 1200
        ? 'Platinum'
        : c.rating >= 1100
          ? 'Gold'
          : c.rating >= 1000
            ? 'Silver'
            : 'Bronze'
}
export function badges(u) {
  const s = u.stats,
    c = u.career
  return [
    ['First deal', 'Play a hand', s.hands >= 1],
    ['Pot winner', 'Win a pot', s.wins >= 1],
    ['Regular', 'Play 100 hands', s.hands >= 100],
    ['Veteran', 'Play 1,000 hands', s.hands >= 1000],
    [
      'Finalist',
      'Finish in the top three of a human field of four or more',
      !!c.bestFinish && c.bestFinish <= 3,
    ],
    ['Champion', 'Win a tournament against other players', c.titles > 0],
    ['High roller', 'Reach a rating of 1,100', c.peak >= 1100],
  ].map(([title, goal, earned]) => ({ title, goal, earned }))
}

function record(db, users, room, num, rows, ended) {
  const humans = rows
    .filter((p) => Object.hasOwn(users, p.id))
    .map((p) => ({ ...p, old: users[p.id].career.rating }))
  if (!humans.length) return
  const vs = humans.length - 1
  for (const p of humans) {
    const u = users[p.id],
      c = u.career
    let change = 0
    for (const q of humans)
      if (q !== p) {
        const outcome = p.place === q.place ? 0.5 : p.place < q.place ? 1 : 0
        const expected = 1 / (1 + 10 ** ((q.old - p.old) / 400))
        change += outcome - expected
      }
    // Simultaneous, field-normalized Elo. No rating gain for beating bots.
    const delta = vs ? Math.round(((num === 0 ? 40 : 8) * change) / vs) : 0
    const rating = p.old + delta
    db.prepare('INSERT INTO finishes VALUES(?,?,?,?,?,?,?,?)').run(
      p.id,
      room,
      num,
      p.place,
      rows.length,
      delta,
      rating,
      ended,
    )
    c.games++
    c.rating = rating
    c.peak = Math.max(c.peak, rating)
    if (vs) c.rated++
    if (p.place === 1 && !rows.some((q) => q.id !== p.id && q.place === 1)) c.firsts++
    if (num === 0) {
      c.events++
      if (p.place === 1 && vs) c.titles++
      if (humans.length >= 4 && rows.length === humans.length)
        c.bestFinish = Math.min(c.bestFinish || Infinity, p.place)
    }
  }
}
export function ringResult(db, users, code, h) {
  const net = (p) => p.stack - p.initial
  const rows = h.players.map((p) => ({
    id: p.id,
    place: 1 + h.players.filter((q) => net(q) > net(p)).length,
  }))
  record(db, users, code, h.number, rows, h.end)
}
export function tournamentResult(db, users, r, ended = Date.now()) {
  record(db, users, r.code, 0, r.places, ended)
}

export function restoreResults(db, state) {
  for (const u of Object.values(state.users)) u.career ??= career()
  // One chronological pass over already-settled games, in the same transaction as the version marker.
  const events = new Map()
  for (const r of Object.values(state.rooms))
    if (r.cfg.tourney && r.champion && r.places?.length) events.set(r.code, r)
  const last = new Map()
  for (const { room, i } of db.prepare('SELECT room,MAX(rowid) AS i FROM hands GROUP BY room').all())
    if (events.has(room)) last.set(room, i)
  let cursor = 0
  while (true) {
    const page = db
      .prepare('SELECT rowid AS i, room, data FROM hands WHERE rowid>? ORDER BY rowid LIMIT 50')
      .all(cursor)
    if (!page.length) break
    for (const row of page) {
      cursor = row.i
      const r = state.rooms[row.room]
      if (!r) continue
      if (r.cfg.tourney && last.get(row.room) !== row.i) continue
      const h = JSON.parse(row.data)
      if (r.cfg.tourney) tournamentResult(db, state.users, r, h.end)
      else if (h.done) ringResult(db, state.users, row.room, h)
    }
  }
}

export function leaderboard(users, viewer, requested) {
  const list = Object.values(users).filter((p) => !p.suspended && (p.stats.hands || p.career.games))
  list.sort((a, b) => b.career.rating - a.career.rating || a.career.alias.localeCompare(b.career.alias))
  const total = list.length,
    limit = 25
  const myIndex = viewer ? list.indexOf(viewer) : -1
  const offset =
    Math.max(
      0,
      Math.min(
        Math.floor(Math.max(0, total - 1) / limit),
        Number.isSafeInteger(requested) ? requested : 0,
      ),
    ) * limit
  const project = (p, i) => {
    const c = p.career
    let j = i
    while (j > 0 && list[j - 1].career.rating === c.rating) j--
    return {
      rank: j + 1,
      name: p.showRankName ? p.name : c.alias,
      rating: c.rating,
      games: c.games,
      level: level(c),
      self: p === viewer,
    }
  }
  return {
    page: offset / limit,
    pages: Math.ceil(total / limit),
    total,
    me: myIndex >= 0 ? project(viewer, myIndex) : null,
    rows: list.slice(offset, offset + limit).map((p, i) => project(p, i + offset)),
  }
}
