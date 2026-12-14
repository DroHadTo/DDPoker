import { check } from './engine.js'

export const GRACE = 90_000
const FRESH = 32_000
const active = (r) => r.cfg.tourney && !r.champion && !r.closed
const eligible = (r, id) => !!(r.seats.some((s) => s.id === id && !s.bot) || r.order?.includes(id))
export const isStaff = (r, id) => r.host === id || !!(r.cfg.tourney && r.coHosts?.includes(id))

// Keep operational presence separate from profile visibility and from table projections.
// The same account in another game cannot renew this host's lease.
export function hosting(db, users, notify) {
  const clocks = new Map()
  const key = (r, id) => r.code + ':' + id
  function load() {
    clocks.clear()
    for (const row of db.prepare('SELECT * FROM attendance').all())
      clocks.set(row.room + ':' + row.player, { since: row.joined, last: row.seen, saved: row.seen })
  }
  load()
  const upsert = db.prepare(
    'INSERT OR REPLACE INTO attendance (room,player,joined,seen) VALUES(?,?,?,?)',
  )
  function visit(r, id, now = Date.now()) {
    if (!active(r) || (!eligible(r, id) && r.host !== id)) return
    const k = key(r, id)
    const stamp = clocks.get(k)
    const since = stamp?.since && now - stamp.last < FRESH ? stamp.since : now
    let saved = stamp?.saved || 0
    if (!stamp || r.host === id || now - saved >= 10000 || since !== stamp.since) {
      upsert.run(r.code, id, since, now)
      saved = now
    }
    clocks.set(k, { since, last: now, saved })
  }
  function drop(r, id) {
    if (!r.cfg.tourney) return
    if (r.host === id) r.hostSince = Date.now()
    r.coHosts = (r.coHosts || []).filter((x) => x !== id)
    db.prepare('DELETE FROM attendance WHERE room=? AND player=?').run(r.code, id)
    clocks.delete(key(r, id))
  }
  function signedOut(id) {
    // Retain the host's grace period, but exclude signed-out players from succession.
    db.prepare('UPDATE attendance SET joined=0 WHERE player=?').run(id)
    for (const [key, stamp] of clocks) if (key.endsWith(':' + id)) stamp.since = 0
  }
  function finish(r) {
    if (!r.cfg.tourney) return
    db.prepare('DELETE FROM attendance WHERE room=?').run(r.code)
    for (const k of clocks.keys()) if (k.startsWith(r.code + ':')) clocks.delete(k)
  }
  function announce(r, message) {
    r.hostChange = { message, at: Date.now(), version: (r.hostChange?.version || 0) + 1 }
    const recipients = new Set([r.host, ...r.access, ...(r.order || []), ...r.seats.map((p) => p.id)])
    for (const id of recipients)
      if (!r.kicked.includes(id)) notify(id, message + ' · ' + r.cfg.name, r.code)
  }
  const human = (r, id) =>
    typeof id === 'string' &&
    eligible(r, id) &&
    !r.kicked.includes(id) &&
    users()[id] &&
    !users()[id].suspended
  function manage(r, actor, id, action) {
    check(active(r) && r.host === actor, 'Only the tournament host can assign roles.')
    check(id !== actor && human(r, id), 'Choose another tournament player.')
    const current = r.coHosts || []
    if (action === 'transfer') return assign(r, id, false)
    const add = action === 'cohost'
    check(add !== current.includes(id), 'This role has already changed.')
    r.coHosts = add ? [...current, id] : current.filter((x) => x !== id)
    announce(r, users()[id].name + (add ? ' is now a co-host' : ' is no longer a co-host'))
  }
  function assign(r, id, automatic) {
    r.coHosts = (r.coHosts || []).filter((x) => x !== id)
    r.host = id
    r.hostSince = Date.now()
    if (!r.access.includes(id)) r.access.push(id)
    announce(r, users()[id].name + (automatic ? ' is now host after a disconnect' : ' is now the host'))
  }
  function deadline(r) {
    return Math.max(r.hostSince || 0, clocks.get(key(r, r.host))?.last || 0) + GRACE
  }
  function successor(r, now) {
    const available = (id) =>
      id !== r.host &&
      human(r, id) &&
      clocks.get(key(r, id))?.since &&
      now - (clocks.get(key(r, id))?.last ?? -Infinity) < FRESH
    const longest = (ids) =>
      ids.filter(available).sort((a, b) => {
        const diff = clocks.get(key(r, a)).since - clocks.get(key(r, b)).since
        return diff || a.localeCompare(b)
      })[0]
    return (
      longest(r.coHosts || []) || longest(r.seats.filter((p) => !p.bot && p.stack > 0).map((p) => p.id))
    )
  }
  function due(r, now = Date.now()) {
    if (!active(r)) return Infinity
    const at = deadline(r)
    // No candidate means wait for the next authenticated visit, without spinning an alarm.
    if (at <= now && !successor(r, now)) return Infinity
    return at
  }
  function migrate(r, now = Date.now()) {
    if (!active(r) || deadline(r) > now) return false
    const next = successor(r, now)
    if (!next) return false
    assign(r, next, true)
    return true
  }
  function view(r, id) {
    if (!r.cfg.tourney) return
    const people = r.order || r.seats.map((s) => s.id)
    const staff = isStaff(r, id)
    const coHosts = (r.coHosts || []).filter((x) => human(r, x))
    return {
      staff,
      coHosts,
      change: r.hostChange,
      people: people.filter((x) => human(r, x)).map((x) => ({ id: x, name: users()[x].name })),
      // Do not expose individual attendance times, account settings or private profiles.
      takeoverAt: active(r) && Date.now() >= deadline(r) - GRACE + FRESH ? deadline(r) : undefined,
    }
  }
  return { load, visit, drop, signedOut, finish, manage, due, migrate, view }
}
