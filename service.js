import { randomInt, randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import {
  dealHash,
  verifyDeal,
  revealStreet,
  check,
  disclose,
  act,
  start,
  vote,
  botAction,
  botLevel,
  BOT_LEVELS,
  view,
  limits,
  levelAt,
  LEVEL_LIMIT,
  MIN_HOLD,
} from './engine.js'
import {
  capacity,
  tableFor,
  activeTables,
  running,
  startEvent,
  dealRound,
  settleRound,
  eventView,
} from './tournament.js'
import { hosting, isStaff } from './hosting.js'
import { allow, cleanJpeg, limited } from './privacy.js'

import {
  resultSchema,
  restoreResults,
  ringResult,
  tournamentResult,
  career,
  level,
  badges,
  leaderboard,
} from './ratings.js'
export const schema = `${resultSchema}
CREATE TABLE IF NOT EXISTS store(k TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, salt TEXT, hash BLOB, pic BLOB);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, id TEXT, expiry INTEGER);
CREATE INDEX IF NOT EXISTS session_owner ON sessions(id,expiry);
CREATE TABLE IF NOT EXISTS auth_windows(id TEXT, purpose TEXT, tries INTEGER, until INTEGER, PRIMARY KEY(id,purpose));
CREATE TABLE IF NOT EXISTS hands(room TEXT, num INTEGER, data TEXT, PRIMARY KEY(room,num));
CREATE TABLE IF NOT EXISTS history(id TEXT, room TEXT, num INTEGER, row TEXT, PRIMARY KEY(id,room,num));
CREATE INDEX IF NOT EXISTS user_hands ON history(id);
CREATE TABLE IF NOT EXISTS entities(kind TEXT, id TEXT, body TEXT, PRIMARY KEY(kind,id));
CREATE TABLE IF NOT EXISTS keys(id TEXT PRIMARY KEY, hash TEXT);
CREATE TABLE IF NOT EXISTS attendance(room TEXT, player TEXT, joined INTEGER, seen INTEGER, PRIMARY KEY(room,player));`

const publicActions = new Set(['login', 'register', 'reset', 'home', 'leaderboard'])
const operationBudget = new Map([
  ...['friend', 'report', 'invite', 'announce', 'joinClub', 'note'].map((op) => [op, 'social']),
  ...['create', 'club', 'configure', 'bot'].map((op) => [op, 'setup']),
  ...['profile', 'sessions'].map((op) => [op, 'account']),
  ...['finishes', 'history', 'replay'].map((op) => [op, 'history']),
  ...['act', 'deal', 'disclose', 'vote'].map((op) => [op, 'action']),
  ['chat', 'message'],
  ['dm', 'message'],
  ['watch', 'watch'],
  ['observe', 'watch'],
  ['signal', 'signal'],
])
const playFields = new Map([
  ['act', ['type', 'amount', 'number', 'turn']],
  ['deal', []],
  ['disclose', ['number', 'show']],
  ['vote', ['number', 'yes']],
])
function verifyRoom(r) {
  if (r.closed) return
  for (const t of activeTables(r)) verifyDeal(t)
  const rows = Object.values(r.ledger)
  const total = rows.reduce((sum, p) => sum + p.input - p.out, 0)
  if (
    !Number.isSafeInteger(total) ||
    rows.some((p) => ![p.input, p.out].every((v) => Number.isSafeInteger(v) && v >= 0)) ||
    r.seats.some(
      (p) =>
        !Number.isSafeInteger(p.stack) ||
        p.stack < 0 ||
        !r.ledger[p.id] ||
        r.ledger[p.id].reserved !== undefined,
    ) ||
    new Set(r.seats.map((p) => p.id)).size !== r.seats.length ||
    r.seats.reduce((sum, p) => sum + p.stack, 0) !== total
  )
    throw Error('Table balance error')
}

export function buildService(db, pass, signal, secure = false, moderatorId = '') {
  const get = (sql, ...a) => db.prepare(sql).get(...a)
  const run = (sql, ...a) => db.prepare(sql).run(...a)
  function read() {
    const old = get("SELECT value FROM store WHERE k='game'")
    const data = old ? JSON.parse(old.value) : { users: {}, rooms: {}, clubs: {}, reports: [] }
    for (const { kind, id, body } of db.prepare('SELECT * FROM entities').all()) {
      if (kind === 'reports') data.reports = JSON.parse(body)
      else data[kind][id] = JSON.parse(body)
    }
    for (const r of Object.values(data.rooms)) {
      if (r.tables) r.seats = r.tables.flatMap((t) => t.seats)
      if (r.cfg.tourney) r.hostSince ||= Date.now()
      // A custom schedule needs a level mark. Adopt one from the hands already dealt.
      if (r.cfg.schedule && !r.level) r.level = { i: 0, at: r.started || Date.now(), hands: 0 }
      if (!r.closed) {
        r.watchKey ||= 'W' + randomBytes(12).toString('hex').toUpperCase()
        r.cfg.paced = true
        for (const t of activeTables(r)) t.cfg.paced = true
        // Pre-upgrade observers are no longer room members. Eliminated players retain access.
        r.access = r.access.filter(
          (id) => r.host === id || r.order?.includes(id) || r.seats.some((p) => p.id === id),
        )
      }
      if (!r.closed && !r.integrityVersion) {
        // Adopt in-flight hands from before the integrity upgrade once.
        for (const t of activeTables(r)) if (t.hand) t.dealHash = dealHash(t.hand)
        for (const p of r.seats) delete p.request
        if (!r.cfg.tourney) r.pending = r.pending.filter((q) => !r.ledger[q.id])
        r.integrityVersion = 1
      }
    }
    return data
  }
  let state = read()
  let cache = new Map()
  function save() {
    for (const kind of ['users', 'rooms', 'clubs', 'reports']) {
      for (const [id, value] of Object.entries(
        kind === 'reports' ? { all: state.reports } : state[kind],
      )) {
        const body = JSON.stringify(value)
        if (cache.get(kind + id) === body) continue
        if (kind === 'rooms') verifyRoom(value)
        run('INSERT OR REPLACE INTO entities VALUES(?,?,?)', kind, id, body)
        cache.set(kind + id, body)
      }
    }
    if (get("SELECT value FROM store WHERE k='game'")) run("DELETE FROM store WHERE k='game'")
  }
  function shortCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    for (let i = 0; i < 100; i++) {
      const code = Array.from({ length: 5 }, () => chars[randomInt(chars.length)]).join('')
      if (
        /[A-Z]/.test(code) &&
        /\d/.test(code) &&
        !Object.hasOwn(state.rooms, code) &&
        !aliases.has(code)
      )
        return code
    }
    throw Error('Room codes temporarily unavailable')
  }
  const aliases = new Map()
  function restoreAliases() {
    aliases.clear()
    for (const room of Object.values(state.rooms)) if (room.invite) aliases.set(room.invite, room.code)
  }
  restoreAliases()
  if (!get("SELECT value FROM store WHERE k='career-v1'")) {
    db.atomic(() => {
      restoreResults(db, state)
      for (const room of Object.values(state.rooms))
        if (!room.closed && room.code.length > 5 && !room.invite) {
          room.invite = shortCode()
          aliases.set(room.invite, room.code)
        }
      save()
      run("INSERT INTO store(k,value) VALUES('career-v1','1')")
    })
  }
  const uid = (n = 8) => randomBytes(n).toString('hex').toUpperCase()
  const sha = (x) => createHash('sha256').update(x).digest('hex')
  const valid = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max
  function text(v, max, min = 0) {
    check(
      typeof v === 'string' && v.trim().length >= min && v.trim().length <= max,
      'Please check the length of your entry.',
    )
    return v.trim().replace(/[\x00-\x1F\u202A-\u202E]/g, ' ')
  }
  function username(n, id) {
    check(
      typeof n === 'string' && /^[a-zA-Z0-9_]{3,18}$/.test(n),
      'Use 3 to 18 letters, numbers or underscores.',
    )
    check(
      !Object.values(state.users).some((u) => u.name.toLowerCase() === n.toLowerCase() && u.id !== id),
      'That username is taken.',
    )
    return n
  }
  function avatar(u, pic) {
    if (pic === undefined) return
    check(pic === null || typeof pic === 'string', 'Invalid image.')
    const b = pic ? cleanJpeg(Buffer.from(pic, 'base64')) : null
    run('UPDATE accounts SET pic=? WHERE id=?', b, u.id)
    u.pic = b ? uid(16) : ''
  }
  const online = new Map()
  const here = (id) => Date.now() - (online.get(id) || 0) < 18000
  function player(id) {
    const u = state.users[id]
    return u
      ? {
          id,
          name: u.name,
          pic: u.sharePic ? u.pic : '',
          online: u.sharePresence ? here(id) : undefined,
        }
      : { id, name: 'Practice', bot: true }
  }
  function notify(id, message, code = '') {
    const u = state.users[id]
    if (!u) return
    u.alerts.unshift({ message, code, at: Date.now() })
    u.alerts.length = Math.min(30, u.alerts.length)
  }
  const roles = hosting(db, () => state.users, notify)
  // A host may send a full custom blind schedule. Every level needs a legal
  // small/big blind pair and either a time or a hand count that ends it.
  function blindSchedule(v) {
    if (v === undefined) return undefined
    check(Array.isArray(v) && v.length >= 1 && v.length <= LEVEL_LIMIT, 'Add 1 to ' + LEVEL_LIMIT + ' blind levels.')
    return v.map((l, i) => {
      const label = 'Level ' + (i + 1) + ': '
      check(l && typeof l === 'object' && !Array.isArray(l), label + 'check the blinds.')
      for (const [key, max, min] of [
        ['sb', 100000000, 0],
        ['bb', 100000000, 1],
        ['ante', 100000000, 0],
        ['minutes', 600, 0],
        ['hands', 1000, 0],
      ])
        check(valid(l[key] ?? 0, min, max), label + 'check ' + key + '.')
      const sb = l.sb ?? 0,
        bb = l.bb,
        ante = l.ante ?? 0,
        minutes = l.minutes ?? 0,
        hands = l.hands ?? 0
      check(bb >= sb && bb >= 1, label + 'the big blind must be at least the small blind.')
      check(ante < bb * 1000, label + 'check the ante.')
      const last = i === v.length - 1
      check(last || minutes > 0 || hands > 0, label + 'set a level duration in minutes or hands.')
      return { sb, bb, ante, minutes, hands }
    })
  }
  function cfg(a) {
    const c = { name: text(a.name, 30, 1), game: a.game }
    check(['nlh', 'plo', 'hilo'].includes(a.game), 'Select a game.')
    for (const [key, max, min] of [
      ['size', 10, 2],
      ['sb', 50000, 1],
      ['bb', 100000, 2],
      ['stack', 10000000, 2],
      ['clock', 600, 0],
      ['bank', 300, 0],
      ['ante', 100000, 0],
      ['bomb', 100, 0],
      ['min', 10000000, 0],
      ['max', 10000000, 0],
    ]) {
      check(valid(a[key], min, max), 'Check ' + key + ' in table settings.')
      c[key] = a[key]
    }
    // Legacy single-timer level length. A custom schedule supersedes it.
    c.level = a.level === undefined ? 10 : a.level
    check(valid(c.level, 1, 120), 'Choose 1 to 120 minutes per level.')
    c.hold = a.hold === undefined ? 0 : a.hold
    check(
      c.hold === 0 || valid(c.hold, MIN_HOLD / 1000, 120),
      'Choose a showdown hold between 5 and 120 seconds.',
    )
    check(
      c.sb < c.bb && c.stack >= c.bb && c.ante < c.stack,
      'The small blind must be below the big blind. Check the stack and ante.',
    )
    check(!c.clock || c.clock >= 5, 'Choose at least 5 seconds or 0 for no timer.')
    for (const k of [
      'approval',
      'public',
      'auto',
      'double',
      'straddle',
      'tourney',
      'rabbit',
      'bounty',
      'twice',
      'reveal',
    ])
      c[k] = !!a[k]
    check(!c.twice || (!c.tourney && !c.double), 'Run it twice requires a single-board ring game.')
    check(!c.bounty || (c.game === 'nlh' && !c.tourney), 'The 7-2 bounty requires a Hold’em ring game.')
    const list = blindSchedule(a.schedule)
    if (list) {
      c.schedule = list
      // The first level seeds the table so a missing schedule never changes the stakes.
      c.sb = list[0].sb
      c.bb = list[0].bb
      c.ante = list[0].ante
      c.level = list[0].minutes || c.level
      check(
        c.sb < c.bb && c.stack >= c.bb && c.ante < c.stack,
        'The first level must start below the starting stack.',
      )
    } else delete c.schedule
    if (c.tourney) {
      c.field = a.field ?? c.size
      check(
        valid(c.field, c.size, 100) && (c.size >= 3 || c.field === 2),
        'Choose 3–10 seats for multi-table play and up to 100 entries.',
      )
      c.min = c.max = c.stack
      c.auto = true
      c.clock ||= 30
    }
    c.min ||= c.stack
    c.max ||= c.stack
    check(
      c.min >= c.bb && c.min <= c.stack && c.max >= c.stack,
      'The stack must be within the buy-in range and the minimum at least one big blind.',
    )
    c.paced = true
    return c
  }
  const live = running
  const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : null)
  const member = (r, id) => r.host === id || r.seats.some((p) => p.id === id) || r.access.includes(id)
  const canSee = (r, id) =>
    !r.kicked.includes(id) &&
    (member(r, id) || r.cfg.public || (r.club && state.clubs[r.club]?.people.includes(id)))
  // A departed account only owns the chips the server recorded on exit.
  // A legacy withdrawal without an unambiguous balance cannot fund a new seat.
  function returnStack(r, id) {
    if (r.cfg.tourney || !Object.hasOwn(r.ledger, id)) return undefined
    return r.ledger[id].reserved ?? 0
  }
  function checkBuyIn(r, id, amount) {
    const balance = returnStack(r, id)
    if (balance === undefined) check(valid(amount, r.cfg.min, r.cfg.max), 'Check the buy-in limits.')
    else
      check(
        Number.isSafeInteger(balance) && balance > 0 && amount === balance,
        'Only your remaining table chips can be used.',
      )
  }
  function seat(r, id, name, pos, amount, bot = false, level = '') {
    checkBuyIn(r, id, amount)
    check(!r.seats.some((p) => p.id === id || p.pos === pos), 'That seat is taken. Select another seat.')
    check(!r.cfg.tourney || !r.started, 'Registration has closed.')
    check(valid(pos, 0, capacity(r) - 1), 'No open seat.')
    const p = { id, name, pos, stack: amount, bank: r.cfg.bank, bot, away: false }
    if (bot) p.level = botLevel(level)
    r.seats.push(p)
    const row = (r.ledger[id] ||= { id, name, input: 0, out: 0 })
    if (row.reserved !== undefined) {
      row.out -= row.reserved
      delete row.reserved
    } else row.input += amount
    r.pending = r.pending.filter((q) => q.id !== id)
    if (r.host !== id) notify(id, 'You have a seat at ' + r.cfg.name, r.code)
  }
  function leave(r, p) {
    check(p, 'Seat unavailable.')
    check(!r.tables, 'Tournament entries are locked.')
    check(
      !live(r) || !r.hand.players.some((x) => x.id === p.id),
      'Finish the current hand before leaving your seat.',
    )
    check(
      !r.cfg.tourney || !r.started || !p.stack || r.champion,
      'A tournament seat stays active until elimination.',
    )
    r.ledger[p.id].out += p.stack
    if (!r.cfg.tourney) r.ledger[p.id].reserved = p.stack
    r.seats = r.seats.filter((x) => x !== p)
    roles.drop(r, p.id)
    if (calls.has(r.code)) calls.get(r.code).delete(p.id)
    if (r.host !== p.id) r.access = r.access.filter((x) => x !== p.id)
    if (!r.cfg.approval && r.pending.length && !r.cfg.tourney) {
      const q = r.pending[0]
      seat(r, q.id, player(q.id).name, p.pos, q.stack)
      if (!r.access.includes(q.id)) r.access.push(q.id)
    }
    if (r.pending.length) notify(r.pending[0].id, 'A seat opened at ' + r.cfg.name, r.code)
  }
  function summary(r, id) {
    return {
      code: r.code,
      cfg: r.cfg,
      invite: r.invite || r.code,
      host: r.host,
      owner: player(r.host).name,
      seats: r.tables ? r.seats.filter((p) => p.stack).length : r.seats.length,
      club: state.clubs[r.club]?.people.includes(id) ? r.club : '',
      locked: !!r.lock,
      mine: member(r, id),
      sat: r.seats.some((p) => p.id === id && (!r.tables || p.stack)),
      champion: r.champion,
      started: r.started,
      closed: r.closed,
    }
  }
  function waitingForShow(t) {
    return t.hand?.done && t.hand.showUntil > Date.now()
  }
  function clockView(r) {
    if (r.champion) return {}
    // A ring game without a blind schedule has no level clock to show.
    if (!r.cfg.tourney && !r.cfg.schedule) return {}
    const at = r.paused && r.pauseAt ? r.pauseAt : Date.now()
    const l = levelAt(r, at)
    return { levelStart: r.started || 0, frozenAt: r.paused ? r.pauseAt : 0, blinds: { ...l } }
  }
  // The host sets the next deal's schedule; a live level mark restarts when it changes.
  function setSchedule(r, list) {
    r.cfg.schedule = list
    if (!list) return delete r.level
    r.cfg.sb = list[0].sb
    r.cfg.bb = list[0].bb
    r.cfg.ante = list[0].ante
    r.level = { i: 0, at: Date.now(), hands: r.count || 0 }
  }
  // Lobby broadcasts are read-only. Never reuse the invitation, member projection,
  // messages, private profile data, seat IDs or raw action history in this feed.
  const broadcastRoom = (key) =>
    typeof key === 'string' && /^W[0-9A-F]{24}$/.test(key)
      ? Object.values(state.rooms).find((r) => r.watchKey === key)
      : undefined
  function canWatch(r, id) {
    if (
      !r ||
      r.closed ||
      !r.started ||
      r.kicked.includes(id) ||
      !state.users[id] ||
      state.users[id].blocked.includes(r.host) ||
      state.users[r.host]?.blocked.includes(id)
    )
      return false
    return (
      activeTables(r).some((t) => t.hand && (!t.hand.done || t.hand.end + 120000 > Date.now())) ||
      !!r.nextAt
    )
  }
  function listing(r) {
    const { game, tourney, size, level, sb, bb } = r.cfg
    return {
      key: r.watchKey,
      name: r.cfg.public ? r.cfg.name : 'Private game · ' + r.watchKey.slice(-5),
      public: r.cfg.public,
      game,
      tourney,
      size,
      level,
      sb,
      bb,
      tables: activeTables(r).length,
      seats: r.seats.filter((p) => !r.tables || p.stack).length,
    }
  }
  function broadcast(r, id, num) {
    check(canWatch(r, id), 'Broadcast unavailable.')
    const t = activeTables(r).find((t) => (t.index || 1) === num) || activeTables(r)[0]
    const { key, tables, seats: count, ...cfg } = listing(r)
    const h = view(t.hand, null)
    const ids = new Map([...t.seats, ...h.players].map((p, i) => [p.id, 'chair' + i]))
    const seat = (p) => ({
      id: ids.get(p.id),
      name: p.name,
      pos: p.pos,
      stack: p.stack,
      bot: p.bot,
      level: p.bot ? botLevel(p.level) : undefined,
      away: p.away,
    })
    const {
      number,
      street,
      stage,
      board,
      second,
      shared,
      game,
      dealer,
      small,
      big,
      sb,
      bb,
      level,
      pot,
      actor,
      done,
      deadline,
      runoutAt,
      showdown,
      turn,
      end,
    } = h
    return {
      code: key,
      watching: true,
      hasAccess: true,
      cfg,
      seats: t.seats.map(seat),
      pending: [],
      ...clockView(r),
      nextAt: r.nextAt,
      paused: r.paused,
      champion: r.champion,
      event: cfg.tourney ? { round: r.round, tables, table: t.index, remaining: count } : undefined,
      hand: {
        number,
        street,
        stage,
        board,
        second,
        shared,
        game,
        dealer,
        small,
        big,
        sb,
        bb,
        level,
        pot,
        actor,
        done,
        deadline,
        runoutAt,
        showdown,
        turn,
        end,
        vote: h.vote ? [] : undefined,
        players: h.players.map((p) => ({
          ...seat(p),
          fold: p.fold,
          put: p.put,
          paid: p.paid,
          cards: p.cards,
          disclosure: p.disclosure,
          last: p.last,
          initial: p.initial,
        })),
        results: h.results.map(({ id, name, amount, label, refund }) => ({
          id: ids.get(id),
          name,
          amount,
          label,
          refund,
        })),
      },
    }
  }
  function roomView(r, u) {
    const id = u.id
    const full = member(r, id),
      t = tableFor(r, id)
    const base = {
      ...summary(r, id),
      ...clockView(r),
      broadcast: canWatch(r, id) ? r.watchKey : undefined,
      count: r.count,
      returnStack: r.seats.some((p) => p.id === id) ? undefined : returnStack(r, id),
      paused: r.paused,
      nextAt: r.nextAt,
      hasAccess: full,
      pending: r.pending
        .filter((p) => isStaff(r, id) || p.id === id)
        .map((p) => ({ ...p, ...player(p.id) })),
      seats: (full ? t.seats : r.seats).map((p) =>
        full
          ? {
              ...p,
              level: p.bot ? botLevel(p.level) : undefined,
              pic: p.id === id ? u.pic : player(p.id).pic,
              online: p.bot || player(p.id).online,
            }
          : { pos: p.pos },
      ),
    }
    if (!full) return base
    return {
      ...base,
      hosting: roles.view(r, id),
      waitUntil: waitingForShow(t) ? t.hand.showUntil : undefined,
      hand: view(t.hand, id, t.recap),
      event: r.cfg.tourney ? eventView(r, id) : undefined,
      chat: (t.chat || []).filter((m) => !u.blocked.includes(m.from)),
      ledger: Object.values(r.ledger).map(({ id, name, input, out }) => ({ id, name, input, out })),
    }
  }
  function season() {
    return new Date().toISOString().slice(0, 7)
  }
  function home(u) {
    const id = u.id
    const rooms = Object.values(state.rooms)
      .filter((r) => !r.closed && canSee(r, id))
      .map((r) => summary(r, id))
      .reverse()
    const ranking = Object.values(state.users)
      .filter((p) => p.rankPublic && p.season === season() && p.points)
      .sort((a, b) => b.points - a.points)
      .slice(0, 50)
      .map((p) => ({ name: p.name, points: p.points }))
    return {
      season: season(),
      ranking,
      suspended:
        u.id === moderatorId
          ? Object.values(state.users)
              .filter((p) => p.suspended)
              .map((p) => ({ id: p.id, name: p.name }))
          : undefined,
      reports:
        u.id === moderatorId
          ? state.reports.map((p) => ({
              target: p.target,
              who: player(p.target).name,
              at: p.at,
              msg: p.msg,
            }))
          : undefined,
      me: {
        ...u,
        skill: level(u.career),
        achievements: badges(u),
        moderator: u.id === moderatorId,
        friends: u.friends.map(player),
        requests: u.requests.map(player),
        blocked: u.blocked.map(player),
      },
      rooms,
      broadcasts: Object.values(state.rooms)
        .filter((r) => canWatch(r, id) && !r.champion)
        .map(listing)
        .reverse(),
      clubs: Object.values(state.clubs)
        .filter((c) => c.people.includes(id))
        .map((c) => ({ ...c, people: c.people.map(player) })),
      online: Object.keys(state.users).filter(here).length,
    }
  }
  function archive(r) {
    const h = r.hand
    verifyDeal(r)
    if (!h?.done || r.saved === h.number) return
    r.saved = h.number
    if (!r.cfg.tourney) ringResult(db, state.users, r.code, h)
    // The nested recap duplicates this hand; the replay rebuilds it from the record.
    const compact = { ...h, deck: [], recap: undefined }
    run('INSERT INTO hands VALUES(?,?,?)', r.code, h.number, JSON.stringify(compact))
    for (const p of h.players) {
      const u = state.users[p.id]
      if (!u) continue
      const net = p.stack - p.initial
      const won = h.results.some((x) => x.id === p.id && !x.refund)
      u.stats.hands++
      u.stats.net += net
      if (won) u.stats.wins++
      u.stats.best = Math.max(u.stats.best, net)
      run(
        'INSERT INTO history VALUES(?,?,?,?)',
        u.id,
        r.code,
        h.number,
        JSON.stringify({
          code: r.code,
          name: r.cfg.name,
          game: h.game,
          number: h.number,
          end: h.end,
          net,
          won,
          cards: p.cards,
          board: h.board,
        }),
      )
    }
    for (const p of [...r.seats]) if (p.exit && !r.cfg.tourney) leave(r, p)
    if (r.champion) r.nextAt = 0
  }
  function session(req) {
    const prefix = req.scoped ? '__Secure-ddpoker=' : secure ? '__Host-ddsession=' : 'ddsession='
    const cookies = (req.headers.cookie || '')
      .split(';')
      .map((c) => c.trim())
      .filter((c) => c.startsWith(prefix))
    const token = cookies.length === 1 ? cookies[0].slice(prefix.length) : ''
    if (!/^[A-F0-9]{64}$/.test(token)) return { sid: '', u: undefined }
    const sid = sha(token)
    return {
      sid,
      u: state.users[get('SELECT id FROM sessions WHERE token=? AND expiry>?', sid, Date.now())?.id],
    }
  }
  // Call signalling is ephemeral. Only participants explicitly in this table call exchange offers.
  const calls = new Map()
  function call(a, u, sid) {
    const r = own(state.rooms, a.code)
    check(r && !r.closed && member(r, u.id) && !r.kicked.includes(u.id), 'This room is unavailable.')
    if (!calls.has(r.code)) calls.set(r.code, new Map())
    const group = calls.get(r.code)
    check(!r.cfg.tourney && r.seats.some((p) => p.id === u.id), 'Calls require a ring game seat.')
    for (const [id, peer] of group) {
      if (peer.until < Date.now() || r.kicked.includes(id) || !r.seats.some((p) => p.id === id))
        group.delete(id)
    }
    if (a.op === 'callStart') {
      check(
        !r.seats.some((p) => state.users[p.id]?.blocked.includes(u.id) || u.blocked.includes(p.id)),
        'A block prevents joining this call.',
      )
      check(
        r.seats.some((s) => s.id === u.id),
        'Take a seat before joining the call.',
      )
      group.set(u.id, { sid, inbox: [], instance: uid(), until: Date.now() + 12000 })
    }
    const me = group.get(u.id)
    check(me?.sid === sid, 'Call disconnected.')
    if (a.op === 'callEnd') {
      group.delete(u.id)
      return true
    }
    if (a.op === 'signal') {
      const other = group.get(a.to)
      check(!u.blocked.includes(a.to) && !state.users[a.to]?.blocked.includes(u.id), 'Peer unavailable.')
      check(other && other !== me && other.inbox.length < 80, 'Peer left.')
      check(a.packet && JSON.stringify(a.packet).length < 50000, 'Invalid signal.')
      other.inbox.push({ from: u.id, instance: me.instance, packet: a.packet })
      return true
    }
    me.until = Date.now() + 12000
    return {
      members: [...group]
        .filter(([id]) => id !== u.id)
        .map(([id, p]) => ({ id, instance: p.instance, name: player(id).name })),
      signals: me.inbox.splice(0),
    }
  }
  const attempts = new Map()
  // A short, account-wide budget survives a service restart. No submitted names, IPs
  // or credential values are stored. Recovery has a separate window from login.
  function reserveAttempt(id, purpose) {
    const now = Date.now()
    const recent = get('SELECT tries,until FROM auth_windows WHERE id=? AND purpose=?', id, purpose)
    if (!recent || recent.until <= now) {
      run('INSERT OR REPLACE INTO auth_windows VALUES(?,?,1,?)', id, purpose, now + 60000)
    } else {
      if (recent.tries >= 12) limited(recent.until - now)
      run('UPDATE auth_windows SET tries=tries+1 WHERE id=? AND purpose=?', id, purpose)
    }
  }
  function allowRead(req, category) {
    allow(attempts, req.socket.remoteAddress, category)
  }
  function handler(a, req, res) {
    const { sid, u } = session(req)
    const op = a.op
    if (op === 'login' || op === 'register') {
      const n = text(a.name, 18, 3)
      check(
        typeof a.password === 'string' && a.password.length >= 8 && a.password.length <= 128,
        'Use 8 to 128 characters for your password.',
      )
      let who
      if (op === 'register') {
        const id = uid(),
          salt = req.salt || uid(16)
        who = state.users[id] = {
          id,
          name: username(n),
          bio: '',
          sharePic: a.sharePic === true,
          sharePresence: false,
          rankPublic: false,
          career: career(),
          showRankName: false,
          pic: '',
          friends: [],
          requests: [],
          alerts: [],
          blocked: [],
          inbox: [],
          notes: {},
          stats: { hands: 0, net: 0, wins: 0, best: 0 },
        }
        run('INSERT INTO accounts VALUES(?,?,?,NULL)', id, salt, req.digest || pass(a.password, salt))
        avatar(who, a.pic)
      } else {
        who = Object.values(state.users).find((v) => v.name.toLowerCase() === n.toLowerCase())
        const auth = who && get('SELECT * FROM accounts WHERE id=?', who.id)
        const digest = req.digest || pass(a.password, auth?.salt || uid())
        check(
          auth &&
            (!req.salt || req.salt === auth.salt) &&
            timingSafeEqual(digest, Buffer.from(auth.hash)),
          'Check your username and password.',
        )
      }
      run('DELETE FROM sessions WHERE expiry<=?', Date.now())
      check(!who.suspended, 'Account suspended.')
      run('DELETE FROM auth_windows WHERE id=? AND purpose=?', who.id, 'login')
      // Count active sessions per account and retire the oldest on a fresh login.
      run(
        'DELETE FROM sessions WHERE token IN (SELECT token FROM sessions WHERE id=? ORDER BY expiry DESC,rowid DESC LIMIT -1 OFFSET 11)',
        who.id,
      )
      const token = uid(32)
      run('INSERT INTO sessions VALUES(?,?,?)', sha(token), who.id, Date.now() + 2592000000)
      res.setHeader(
        'Set-Cookie',
        (req.scoped ? '__Secure-ddpoker=' : secure ? '__Host-ddsession=' : 'ddsession=') +
          token +
          '; HttpOnly; SameSite=Strict; Path=' +
          (req.scoped ? '/games/DDPoker' : '/') +
          '; Max-Age=2592000' +
          (secure ? '; Secure' : ''),
      )
      online.set(who.id, Date.now())
      return home(who)
    }
    if (op === 'reset') {
      const user = Object.values(state.users).find(
        (v) => v.name.toLowerCase() === String(a.name).toLowerCase(),
      )
      check(
        user &&
          typeof a.key === 'string' &&
          get('SELECT hash FROM keys WHERE id=?', user.id)?.hash === sha(a.key.trim().toUpperCase()),
        'Check the recovery details.',
      )
      check(
        typeof a.password === 'string' && a.password.length >= 8 && a.password.length <= 128,
        'Choose an 8–128 character password.',
      )
      const salt = req.salt || uid(16)
      run(
        'UPDATE accounts SET salt=?, hash=? WHERE id=?',
        salt,
        req.digest || pass(a.password, salt),
        user.id,
      )
      run('DELETE FROM sessions WHERE id=?', user.id)
      run('DELETE FROM auth_windows WHERE id=?', user.id)
      roles.signedOut(user.id)
      run('DELETE FROM keys WHERE id=?', user.id)
      for (const group of calls.values()) group.delete(user.id)
      return { me: null }
    }
    if (op === 'leaderboard') return leaderboard(state.users, u, a.page)
    if (!u && op === 'home') return { me: null }
    check(u, 'Sign in again.')
    const id = u.id
    check(!u.suspended, 'Account suspended.')
    online.set(id, Date.now())
    if (op === 'watch') return broadcast(broadcastRoom(a.key), id, a.table)
    if (op === 'logout') {
      for (const group of calls.values()) if (group.get(id)?.sid === sid) group.delete(id)
      res.setHeader(
        'Set-Cookie',
        (req.scoped
          ? '__Secure-ddpoker=; Path=/games/DDPoker'
          : (secure ? '__Host-' : '') + 'ddsession=; Path=/') +
          '; HttpOnly; SameSite=Strict; Max-Age=0' +
          (secure ? '; Secure' : ''),
      )
      run('DELETE FROM sessions WHERE token=?', sid)
      if (!get('SELECT id FROM sessions WHERE id=? AND expiry>? LIMIT 1', id, Date.now()))
        roles.signedOut(id)
      online.delete(id)
      return { me: null }
    }
    if (op === 'home') return home(u)
    if (['callStart', 'callPoll', 'callEnd', 'signal'].includes(op)) return call(a, u, sid)
    if (op === 'finishes') {
      const offset = Number.isSafeInteger(a.page) && a.page >= 0 && a.page < 1000000 ? a.page * 25 : 0
      return db
        .prepare(
          'SELECT num,place,field,delta,rating,ended FROM finishes WHERE id=? ORDER BY ended DESC,rowid DESC LIMIT 25 OFFSET ?',
        )
        .all(id, offset)
    }
    if (op === 'history')
      return db
        .prepare('SELECT row FROM history WHERE id=? ORDER BY rowid DESC LIMIT 200')
        .all(id)
        .map((x) => JSON.parse(x.row))
    if (op === 'replay') {
      check(
        get('SELECT id FROM history WHERE id=? AND room=? AND num=?', id, a.code, a.number),
        'No access to this replay.',
      )
      return view(
        JSON.parse(get('SELECT data FROM hands WHERE room=? AND num=?', a.code, a.number).data),
        id,
      )
    }
    if (op === 'profile') {
      const name = username(a.name, id)
      if (name !== u.name)
        check(
          !Object.values(state.rooms).some((r) => !r.closed && r.seats.some((p) => p.id === id)),
          'Leave active seats before changing your name.',
        )
      u.sharePic = a.sharePic === true
      u.sharePresence = a.sharePresence === true
      u.rankPublic = a.rankPublic === true
      u.showRankName = a.showRankName === true
      u.name = name
      u.bio = text(a.bio, 150)
      avatar(u, a.pic)
      return home(u)
    }
    if (op === 'sessions') {
      for (const group of calls.values()) if (group.get(id)?.sid !== sid) group.delete(id)
      run('DELETE FROM sessions WHERE id=? AND token<>?', id, sid)
      return home(u)
    }
    if (op === 'recovery') {
      check(req.confirmed, 'Confirm your password.')
      const key = uid(20)
      run('INSERT OR REPLACE INTO keys VALUES(?,?)', id, sha(key))
      return { key }
    }
    if (op === 'clear') {
      u.alerts = []
      return home(u)
    }
    if (op === 'friend') {
      check(u.friends.length < 300, 'Friend limit reached.')
      const v = Object.values(state.users).find(
        (x) => x.name.toLowerCase() === String(a.name).toLowerCase(),
      )
      check(v && v !== u && !v.blocked.includes(id) && !u.blocked.includes(v.id), 'Player unavailable.')
      check(v.requests.length < 100 || u.requests.includes(v.id), 'Friend requests full.')
      check(!u.friends.includes(v.id) && !v.requests.includes(id), 'Already connected or requested.')
      if (u.requests.includes(v.id)) {
        u.friends.push(v.id)
        v.friends.push(id)
        u.requests = u.requests.filter((x) => x !== v.id)
        notify(v.id, u.name + ' accepted your request.')
      } else {
        v.requests.push(id)
        notify(v.id, u.name + ' sent a friend request.')
      }
      return home(u)
    }
    if (['dm', 'block', 'unblock', 'report', 'note', 'decline'].includes(op)) {
      const v = own(state.users, a.id)
      check(v && v !== u, 'Player unavailable.')
      if (op === 'dm') {
        check(u.friends.includes(v.id) && !v.blocked.includes(id), 'Friends only.')
        const m = { from: id, to: v.id, msg: text(a.msg, 300, 1), at: Date.now() }
        for (const t of [u, v]) {
          t.inbox.push(m)
          t.inbox = t.inbox.slice(-150)
        }
        notify(v.id, 'Message from ' + u.name)
      } else if (op === 'report') {
        check(
          state.reports.filter((r) => r.id === id && r.at > Date.now() - 86400000).length < 10,
          'Daily report limit reached.',
        )
        state.reports.push({ id, target: v.id, at: Date.now(), msg: text(a.msg, 300, 1) })
      } else if (op === 'note') u.notes[v.id] = text(a.msg, 300)
      else if (op === 'decline') u.requests = u.requests.filter((x) => x !== v.id)
      else if (op === 'unblock') u.blocked = u.blocked.filter((x) => x !== v.id)
      else {
        if (!u.blocked.includes(v.id)) u.blocked.push(v.id)
        for (const group of calls.values()) if (group.has(id) && group.has(v.id)) group.delete(id)
        for (const t of [u, v])
          for (const k of ['friends', 'requests']) t[k] = t[k].filter((x) => x !== (t === u ? v.id : id))
      }
      return home(u)
    }
    if (op === 'deleteProfile') {
      check(req.confirmed, 'Confirm your password.')
      check(
        !Object.values(state.rooms).some(
          (r) =>
            !r.closed &&
            (r.host === id ||
              r.seats.some((p) => p.id === id && (!r.tables || (!r.champion && p.stack)))),
        ),
        'Leave your seats and transfer or close your tables first.',
      )
      for (const group of calls.values()) group.delete(id)
      for (const v of Object.values(state.users)) {
        v.friends = v.friends.filter((x) => x !== id)
        v.requests = v.requests.filter((x) => x !== id)
        v.blocked = v.blocked.filter((x) => x !== id)
        v.inbox = v.inbox.filter((m) => m.from !== id && m.to !== id)
      }
      for (const r of Object.values(state.rooms)) {
        roles.drop(r, id)
        r.pending = r.pending.filter((q) => q.id !== id)
        r.access = r.access.filter((x) => x !== id)
        for (const t of [r, ...(r.tables || [])]) t.chat = (t.chat || []).filter((m) => m.from !== id)
      }
      for (const club of Object.values(state.clubs)) {
        club.people = club.people.filter((p) => p !== id)
        if (club.host === id) {
          club.host = club.people[0] || null
          club.post = ''
        }
      }
      for (const table of ['keys', 'accounts', 'sessions', 'auth_windows', 'history', 'finishes'])
        run('DELETE FROM ' + table + ' WHERE id=?', id)
      run('DELETE FROM entities WHERE kind=? AND id=?', 'users', id)
      delete state.users[id]
      online.delete(id)
      cache.delete('users' + id)
      return { me: null }
    }
    if (op === 'moderate') {
      check(u.id === moderatorId, 'Moderator only.')
      const target = own(state.users, a.id)
      check(target && target.id !== moderatorId, 'Invalid player.')
      check(['ban', 'resolve', 'reinstate'].includes(a.action), 'Invalid action.')
      if (a.action === 'ban') {
        target.suspended = true
        run('DELETE FROM sessions WHERE id=?', target.id)
        for (const r of Object.values(state.rooms)) {
          if (r.host === target.id && !r.started) {
            roles.finish(r)
            r.closed = true
          }
          r.chat = r.chat.filter((m) => m.from !== target.id)
          for (const t of r.tables || []) t.chat = (t.chat || []).filter((m) => m.from !== target.id)
        }
      }
      if (a.action === 'reinstate') {
        target.suspended = false
        return home(u)
      }
      state.reports = state.reports.filter((p) => p.target !== target.id)
      return home(u)
    }
    if (op === 'club') {
      check(Object.values(state.clubs).filter((c) => c.host === id).length < 10, 'Club limit reached.')
      const key = uid(8)
      state.clubs[key] = { key, name: text(a.name, 32, 1), host: id, people: [id], post: '' }
      return home(u)
    }
    if (op === 'joinClub' || op === 'announce') {
      const club = own(state.clubs, a.key)
      check(club, 'Check the club code.')
      if (op === 'announce') {
        check(club.host === id, 'Owner only.')
        club.post = text(a.msg, 300)
      } else if (!club.people.includes(id)) club.people.push(id)
      return home(u)
    }
    if (op === 'create') {
      check(!a.club || typeof a.club === 'string', 'Invalid club.')
      const c = cfg(a),
        code = shortCode()
      if (a.club) {
        check(own(state.clubs, a.club)?.people.includes(id), 'Join this club first.')
        c.public = false
      }
      check(
        Object.values(state.rooms).filter((r) => r.host === id && !r.closed).length < 30,
        'Close an unused table first.',
      )
      const r = (state.rooms[code] = {
        code,
        cfg: c,
        club: a.club || '',
        host: id,
        hostSince: Date.now(),
        access: [id],
        chat: [],
        seats: [],
        pending: [],
        count: 0,
        kicked: [],
        ledger: {},
        integrityVersion: 1,
        watchKey: 'W' + uid(12),
        closed: false,
      })
      if (a.password) r.lock = pass(text(a.password, 50, 4), code).toString('hex')
      seat(r, id, u.name, 0, c.stack)
      roles.visit(r, id)
      return roomView(r, u)
    }
    check(typeof a.code === 'string', 'Invalid room.')
    const r = own(state.rooms, a.code)
    if (
      (!r || r.closed || (!r.cfg.public && !member(r, id) && !r.pending.some((q) => q.id === id))) &&
      ['room', 'join', 'observe'].includes(op)
    ) {
      allow(attempts, req.socket.remoteAddress, r && !r.closed ? 'sharedDiscovery' : 'discovery')
      allow(attempts, id, 'discovery')
    }
    check(r && !r.closed && !r.kicked.includes(id), 'This room is unavailable. Check your invite.')
    const c = r.cfg,
      host = r.host === id,
      me = r.seats.find((p) => p.id === id),
      t = tableFor(r, id),
      cap = capacity(r)
    check(!r.club || state.clubs[r.club]?.people.includes(id), 'Join this club first.')
    const admin = () => check(host, 'Host only.')
    const director = () => check(isStaff(r, id), 'Host only. A designated co-host can also do this.')
    roles.visit(r, id)
    const target = () => {
      const p = r.seats.find((s) => s.id === a.id)
      check(p, 'Seat unavailable.')
      return p
    }
    if (op === 'room') return roomView(r, u)
    if (op === 'observe' || op === 'join')
      check(
        !u.blocked.includes(r.host) && !state.users[r.host].blocked.includes(id),
        'This room is unavailable.',
      )
    if (op === 'observe') return broadcast(r, id, a.table)
    if (op === 'join') {
      check(!me && !r.pending.some((p) => p.id === id), 'You already have a seat or request.')
      check(!c.tourney || !r.started, 'Tournament is underway.')
      check(
        !r.lock || member(r, id) || pass(text(a.password, 50), r.code).toString('hex') === r.lock,
        'Incorrect room password.',
      )
      checkBuyIn(r, id, a.stack)
      check(!c.tourney || r.seats.length < cap, 'Tournament full.')
      const pos =
        r.seats.length === cap
          ? -1
          : c.tourney
            ? Array.from({ length: cap }, (_, i) => i).find((i) => !r.seats.some((p) => p.pos === i))
            : a.pos
      check(pos !== -1 || r.seats.length === cap, 'Choose an open seat.')
      check(
        pos === -1 || (valid(pos, 0, cap - 1) && !r.seats.some((s) => s.pos === pos)),
        'Select an open seat.',
      )
      if (pos === -1 || (!host && c.approval)) {
        r.pending.push({ id, pos, stack: a.stack })
        for (const staffId of [r.host, ...(r.coHosts || [])])
          notify(staffId, u.name + ' requested a seat at ' + c.name, r.code)
      } else {
        seat(r, id, u.name, pos, a.stack)
        roles.visit(r, id)
        if (!r.access.includes(id)) r.access.push(id)
      }
      return roomView(r, u)
    }
    if (op === 'cancel') {
      r.pending = r.pending.filter((q) => q.id !== id)
      return roomView(r, u)
    }
    check(member(r, id), 'Request a seat first.')
    if (op === 'invite') {
      check(u.friends.includes(a.id), 'Friends only.')
      notify(a.id, u.name + ' invited you to ' + c.name, r.code)
    } else if (op === 'approve' || op === 'deny') {
      director()
      const q = r.pending.find((p) => p.id === a.id)
      check(q, 'Request withdrawn.')
      if (op === 'approve') {
        let pos = q.pos
        if (pos < 0 || r.seats.some((p) => p.pos === pos))
          pos = Array.from({ length: cap }, (_, i) => i).find((i) => !r.seats.some((p) => p.pos === i))
        check(pos !== undefined, 'No open seat.')
        seat(r, q.id, player(q.id).name, pos, q.stack)
        if (!r.access.includes(q.id)) r.access.push(q.id)
      } else {
        r.pending = r.pending.filter((p) => p !== q)
        notify(q.id, 'Seat declined at ' + c.name)
      }
    } else if (op === 'bot') {
      admin()
      check(!r.started, 'Add practice bots before the first hand.')
      const level = botLevel(a.level)
      check(
        a.level === undefined || BOT_LEVELS.includes(a.level),
        'Choose an easy, medium or hard bot.',
      )
      const pos = Array.from({ length: cap }, (_, i) => i).find((i) => !r.seats.some((p) => p.pos === i))
      check(pos !== undefined, 'Table full.')
      seat(r, 'bot' + uid(4), 'Bot ' + (pos + 1), pos, c.stack, true, level)
    } else if (op === 'botLevel') {
      admin()
      const p = target()
      check(p.bot && !r.started, 'Choose a bot before the first hand.')
      check(BOT_LEVELS.includes(a.level), 'Choose an easy, medium or hard bot.')
      p.level = a.level
      p.name = 'Bot ' + (p.pos + 1) + ' · ' + a.level[0].toUpperCase() + a.level.slice(1)
    } else if (op === 'chat') {
      t.chat ||= []
      t.chat.push({ from: id, name: u.name, msg: text(a.msg, 250, 1), at: Date.now() })
      t.chat = t.chat.slice(-100)
    } else if (op === 'vote') {
      check(a.number === r.hand?.number, 'This vote has ended.')
      vote(r, id, a.yes === true)
    } else if (op === 'disclose') {
      check(member(r, id), 'Not seated.')
      disclose(t.hand, id, a.number, a.show)
      run(
        'UPDATE hands SET data=? WHERE room=? AND num=?',
        JSON.stringify({ ...t.hand, deck: [], recap: undefined }),
        r.code,
        t.hand.number,
      )
    } else if (op === 'act') {
      check(!t.hand?.deadline || Date.now() < t.hand.deadline, 'Time expired.')
      act(t, id, a)
    } else if (op === 'deal') {
      director()
      check(!r.champion, 'Tournament complete.')
      if (c.tourney) {
        startEvent(r)
        for (const desk of r.tables) archive(desk)
        complete(r)
        return roomView(r, u)
      }
      check(!waitingForShow(r), 'Give players a moment to show or muck.')
      if (r.paused && r.started && r.pauseAt) r.started += Date.now() - r.pauseAt
      r.paused = false
      r.pauseAt = 0
      start(r)
    } else if (op === 'pause') {
      director()
      check(a.paused === undefined || a.paused === !r.paused, 'Pause state already changed.')
      check(!c.tourney || (r.started && !r.champion), 'Tournament is not running.')
      r.paused = !r.paused
      r.nextAt = r.paused ? 0 : r.nextAt
      if (r.paused) r.pauseAt = Date.now()
      else if (r.pauseAt && r.started) {
        r.started += Date.now() - r.pauseAt
        r.pauseAt = 0
      }
      if (!r.paused && !live(r) && r.started && c.auto && !r.champion)
        r.nextAt = Math.max(
          Date.now() + 1200,
          ...activeTables(r)
            .filter(waitingForShow)
            .map((t) => t.hand.showUntil),
        )
    } else if (op === 'away') {
      check(me && !c.tourney, 'Only in ring games.')
      me.away = !me.away
    } else if (op === 'leave') {
      check(!r.tables, 'Tournament entries are locked.')
      check(me, 'No seat.')
      if (live(r) && t.hand?.players.some((p) => p.id === id)) {
        check(!c.tourney, 'Finish the tournament first.')
        me.exit = !me.exit
      } else leave(r, me)
    } else if (op === 'refill' || op === 'stack') {
      check(false, 'Stack changes and refills are disabled.')
    } else if (op === 'cohost' || op === 'uncohost' || (op === 'transfer' && c.tourney)) {
      roles.manage(r, id, a.id, op)
    } else if (op === 'kick' || op === 'transfer') {
      admin()
      check(!r.tables, 'Registration has closed.')
      const p = target()
      check(p.id !== id, 'Choose another player.')
      if (op === 'transfer') {
        check(!p.bot, 'Choose a human player.')
        r.host = p.id
        notify(p.id, 'You now host ' + c.name, r.code)
      } else {
        leave(r, p)
        r.kicked.push(p.id)
      }
    } else if (op === 'configure') {
      admin()
      check(!live(r) && !c.tourney, 'Change rules between hands.')
      const had = !!c.schedule
      r.cfg = cfg({
        ...c,
        sb: a.sb,
        bb: a.bb,
        clock: a.clock,
        auto: a.auto,
        approval: a.approval,
        hold: a.hold,
        reveal: a.reveal,
        schedule: a.schedule,
      })
      if (had !== !!r.cfg.schedule || r.cfg.schedule) setSchedule(r, r.cfg.schedule)
      if (!r.cfg.auto) r.nextAt = 0
      r.chat.push({
        from: id,
        name: 'Host',
        msg: 'Updated rules · Blinds ' + r.cfg.sb + '/' + r.cfg.bb,
      })
      r.chat = r.chat.slice(-100)
    } else if (op === 'rabbit') {
      check(me && c.rabbit && t.hand?.done && !t.hand.showdown, 'Unavailable.')
      return { rabbit: t.hand.deck.slice(0, 5 - t.hand.board.length) }
    } else if (op === 'close') {
      admin()
      check(!live(r) && (!r.tables || r.champion), 'Finish play first.')
      for (const s of r.seats) r.ledger[s.id].out += s.stack
      roles.finish(r)
      r.closed = true
      r.seats = []
      delete r.tables
      delete r.hand
      calls.delete(r.code)
      return { closed: true }
    } else check(false, 'Unknown request.')
    archive(t)
    complete(r)
    return roomView(r, u)
  }
  function complete(r) {
    if (!settleRound(r) || !r.champion) return
    roles.finish(r)
    tournamentResult(db, state.users, r)
    if (!r.ranked) return
    for (const { id, place } of r.places) {
      const p = state.users[id]
      if (!p) continue
      if (p.season !== season()) {
        p.season = season()
        p.points = 0
      }
      p.points += r.order.length - place + (place === 1 ? 5 : 0)
    }
  }
  function commit(fn, scope) {
    try {
      const result = db.atomic(() => {
        const result = fn()
        save()
        return result
      })
      signal(scope)
      return result
    } catch (e) {
      cache.clear()
      state = read()
      restoreAliases()
      roles.load()
      throw e
    }
  }
  function due(t) {
    const h = t.hand
    if (!h || h.done) return Infinity
    if (h.runoutAt) return h.runoutAt
    if (h.vote) return h.deadline
    const s = t.seats.find((x) => x.id === h.players[h.actor].id)
    return Math.min(h.deadline || Infinity, s.bot || s.away || s.exit ? h.botAt : Infinity)
  }
  function nextAlarm() {
    let next = Infinity
    for (const r of Object.values(state.rooms)) {
      if (r.closed || r.champion) continue
      next = Math.min(next, roles.due(r), r.nextAt || Infinity, ...activeTables(r).map(due))
    }
    return next
  }
  function tick() {
    const now = Date.now()
    for (const r of Object.values(state.rooms)) {
      if (r.closed || r.champion) continue
      if (roles.due(r, now) <= now) commit(() => roles.migrate(r, now))
      if (!live(r)) {
        if (r.nextAt && now >= r.nextAt)
          commit(() => {
            r.nextAt = 0
            if (r.tables && !r.paused) {
              dealRound(r, now)
              for (const t of r.tables) archive(t)
              complete(r)
            } else if (
              !r.paused &&
              r.seats.filter((p) => p.stack && (r.cfg.tourney || !p.away)).length > 1 &&
              r.seats.some((s) => !s.bot && here(s.id) && (s.stack || r.cfg.tourney) && !s.away)
            ) {
              start(r)
              archive(r)
            }
          }, r.code)
        continue
      }
      for (const t of activeTables(r)) {
        if (due(t) > now) continue
        verifyDeal(t)
        commit(() => {
          const h = t.hand
          if (h.runoutAt) revealStreet(t, now)
          else if (h.vote) vote(t, h.vote[0], false)
          else {
            const p = h.players[h.actor],
              s = t.seats.find((x) => x.id === p.id)
            const a = s.bot
              ? botAction(h, s)
              : { type: limits(h).call ? 'fold' : 'call', number: h.number, turn: h.turn }
            act(t, p.id, a)
          }
          archive(t)
          complete(r)
        }, r.code)
      }
    }
  }
  function photo(req, id, version) {
    const viewer = session(req).u,
      p = own(state.users, id)
    if (!viewer || !p || !p.pic || p.pic !== version) return
    if (
      viewer.id !== id &&
      (!p.sharePic || p.blocked.includes(viewer.id) || viewer.blocked.includes(id))
    )
      return
    return get('SELECT pic FROM accounts WHERE id=?', id)?.pic
  }
  function prepare(a, req) {
    if (typeof a.code === 'string' && aliases.has(a.code)) a.code = aliases.get(a.code)
    const addr = req.socket.remoteAddress
    if (a.op === 'leaderboard') allow(attempts, addr, 'board')
    const confirm = ['recovery', 'deleteProfile'].includes(a.op)
    const auth = confirm || ['register', 'login', 'reset'].includes(a.op)
    allow(
      attempts,
      addr,
      confirm ? 'confirm' : auth ? 'auth' : a.op === 'join' || a.op === 'observe' ? 'join' : 'request',
    )
    if (auth) {
      check(
        typeof a.password === 'string' && a.password.length >= 8 && a.password.length <= 128,
        'Use 8 to 128 characters for your password.',
      )
      if (!confirm) a.name = text(a.name, 18, 3)
      const who = confirm
        ? session(req).u
        : a.op !== 'register' &&
          Object.values(state.users).find((u) => u.name.toLowerCase() === a.name.toLowerCase())
      if (confirm) check(who && !who.suspended, 'Sign in again.')
      if (who) reserveAttempt(who.id, confirm ? 'confirm' : a.op)
      // A reset always gets a new random salt even when the user already exists.
      req.salt =
        who && a.op !== 'reset' ? get('SELECT salt FROM accounts WHERE id=?', who.id).salt : uid(16)
      return req.salt
    }
  }
  const readonly = [
    'home',
    'watch',
    'observe',
    'leaderboard',
    'finishes',
    'room',
    'history',
    'replay',
    'rabbit',
    'callStart',
    'callEnd',
    'callPoll',
    'signal',
  ]
  function processRequest(a, req, res) {
    check(a && typeof a.op === 'string', 'Invalid action.')
    if (!publicActions.has(a.op)) {
      const { u } = session(req)
      check(u, 'Sign in again.')
      const category = operationBudget.get(a.op)
      if (category) allow(attempts, u.id, category)
    }
    const fields = playFields.get(a.op)
    if (fields)
      check(
        Object.keys(a).every((k) => k === 'op' || k === 'code' || fields.includes(k)),
        'Unexpected play data.',
      )
    if (['recovery', 'deleteProfile'].includes(a.op)) {
      const user = session(req).u
      const auth = user && get('SELECT hash,salt FROM accounts WHERE id=?', user.id)
      check(
        auth &&
          auth.salt === req.salt &&
          timingSafeEqual(req.digest || pass(a.password, auth.salt), Buffer.from(auth.hash)),
        'Confirm your password.',
      )
      run('DELETE FROM auth_windows WHERE id=? AND purpose=?', user.id, 'confirm')
      req.confirmed = true
    }
    // Resolve expired leases before authorizing actions from a returning host.
    const targetRoom = typeof a.code === 'string' && own(state.rooms, a.code)
    if (targetRoom && (fields || !readonly.includes(a.op))) verifyRoom(targetRoom)
    if (targetRoom && roles.due(targetRoom) <= Date.now()) commit(() => roles.migrate(targetRoom))
    const fn = () => handler(a, req, res)
    if (readonly.includes(a.op)) {
      const result = fn()
      if (a.op === 'room' && targetRoom && roles.due(targetRoom) <= Date.now()) {
        commit(() => roles.migrate(targetRoom))
        return fn()
      }
      return result
    }
    return commit(fn, ['act', 'vote', 'chat', 'pause', 'disclose'].includes(a.op) ? a.code : null)
  }
  function canSubscribe(sid, code) {
    const row = get('SELECT id FROM sessions WHERE token=? AND expiry>?', sid, Date.now())
    if (!row || state.users[row.id]?.suspended) return false
    if (!code) return true
    if (code.startsWith('W') && code.length === 25) return canWatch(broadcastRoom(code), row.id)
    const r = own(state.rooms, code)
    return (
      r &&
      !r.closed &&
      !r.kicked.includes(row.id) &&
      (member(r, row.id) || r.pending.some((q) => q.id === row.id))
    )
  }
  const matchesScope = (code, scope) =>
    code === scope || (code?.length === 25 && state.rooms[scope]?.watchKey === code)
  return {
    processRequest,
    prepare,
    allowRead,
    session,
    photo,
    tick,
    nextAlarm,
    canSubscribe,
    matchesScope,
  }
}
