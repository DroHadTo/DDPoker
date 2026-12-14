import test from 'node:test'
import assert from 'node:assert/strict'
import { start, act, view, disclose } from '../engine.js'
import { career, leaderboard, level } from '../ratings.js'
import { fixture, setup } from './support.js'

function ring() {
  const f = fixture(),
    a = f.client('VelvetAce'),
    b = f.client('QuietJack')
  const { code } = a.send('create', setup)
  b.send('join', { code, stack: setup.stack, pos: 1 })
  const players = [a, b]
  const end = () => {
    const { hand: h } = a.send('deal', { code })
    const loser = players.find((p) => p.me.id === h.players[h.actor].id)
    loser.send('act', { code, number: h.number, turn: h.turn, type: 'fold' })
    return { loser, winner: players.find((p) => p !== loser), number: h.number }
  }
  return { ...f, a, b, code, end }
}
test('Short invitations are unique, alphanumeric and survive restart. Login and room discovery are required.', () => {
  const { client, restart } = fixture(),
    p = client('HostUser'),
    guest = client('OtherUser')
  const codes = new Set()
  for (let i = 0; i < 30; i++) {
    const { code } = p.send('create', setup)
    assert.match(code, /^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9]{5}$/)
    codes.add(code)
  }
  assert.equal(codes.size, 30)
  restart()
  const code = [...codes][0]
  assert.equal(guest.send('room', { code }).hasAccess, false)
  for (let i = 0; i < 23; i++) assert.throws(() => guest.send('room', { code: 'ZZ99X' + i }))
  assert.throws(() => guest.send('room', { code }), /one minute/)
  assert.equal(p.send('room', { code }).invite, code)
  guest.send('logout')
  assert.throws(() => guest.send('room', { code }), /Sign in/)
})

test('Folded cards stay private. A winner by folds may reveal only once, with matching replay and no score change.', (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { a, code, end, restart } = ring()
  const { winner, loser, number } = end()
  const see = () =>
    loser.send('replay', { code, number }).players.find((p) => p.id === winner.me.id).cards
  assert.deepEqual(see(), [null, null])
  assert.throws(() => a.send('deal', { code }), /show or muck/)
  assert.throws(() => loser.send('disclose', { code, number, show: true }))
  assert.throws(() => winner.send('disclose', { code, number: number + 1, show: true }))
  winner.send('disclose', { code, number, show: true })
  assert.throws(() => winner.send('disclose', { code, number, show: false }))
  restart()
  assert.ok(see().every(Boolean))
  assert.equal(a.send('finishes').length, 1)
  assert.throws(() => a.send('deal', { code }), /show or muck/)
  now += 15001
  const second = end()
  second.winner.send('disclose', { code, number: second.number, show: false })
  assert.throws(() => second.winner.send('disclose', { code, number: second.number, show: true }))
  assert.deepEqual(
    second.loser
      .send('replay', { code, number: second.number })
      .players.find((p) => p.id === second.winner.me.id).cards,
    [null, null],
  )
})
function hand(n = 3, stack = 100) {
  const r = {
    cfg: { ...setup, game: 'nlh' },
    count: 0,
    seats: Array.from({ length: n }, (_, i) => ({ id: String(i), pos: i, name: 'P' + i, stack })),
  }
  const h = start(r, () => 0)
  const play = (type = 'call', amount) =>
    act(r, h.players[h.actor].id, { turn: h.turn, number: h.number, type, amount })
  return { r, h, play }
}
test('Checked river tables first live seat and winners. A non-winning caller can muck or reveal.', () => {
  const { h, play } = hand()
  h.players[0].cards = ['AH', 'AD']
  h.players[1].cards = ['4C', '8D']
  h.players[2].cards = ['JD', 'QD']
  h.deck = ['AS', '9H', '3C', '7H', '2S']
  while (!h.done) play()
  const bystander = () => view(h, 'observer').players
  assert.deepEqual(
    bystander().map((p) => p.disclosure),
    ['required', 'required', 'hidden'],
  )
  assert.deepEqual(bystander()[2].cards, [null, null])
  assert.throws(() => disclose(h, '0', h.number, false))
  disclose(h, '2', h.number, true)
  assert.deepEqual(bystander()[2].cards, ['JD', 'QD'])
})
test('Last river aggressor and winning hand must show. All-in side pots table every live hand.', () => {
  const { h, play } = hand()
  h.players[0].cards = ['AH', 'AD']
  h.players[1].cards = ['4C', '8D']
  h.players[2].cards = ['JD', 'QD']
  h.deck = ['AS', '9H', '3C', '7H', '2S']
  while (h.stage < 3) play()
  play()
  play('raise', 20)
  while (!h.done) play()
  assert.deepEqual(
    view(h, 'other').players.map((p) => p.disclosure),
    ['required', 'hidden', 'required'],
  )
  const all = hand(3, 40)
  all.play('raise', 40)
  all.play()
  all.play()
  assert.ok(all.h.done && view(all.h, 'other').players.every((p) => p.cards.every(Boolean)))
})
test('Private results, achievements and aliases persist after logout, restart and migration. No login or private data on leaderboard.', () => {
  const { db, code, end, a, b, restart, client } = ring()
  a.send('profile', { name: a.me.name, bio: 'never-publish-this' })
  const { winner } = end()
  const before = winner.send('home').me
  assert.equal(before.career.rating, 1004)
  assert.ok(before.achievements.filter((p) => p.earned).length >= 2)
  const guest = client('AnonymousGuest')
  guest.send('logout')
  const board = guest.send('leaderboard')
  assert.equal(board.rows.length, 2)
  assert.equal(board.me, null)
  for (const row of board.rows)
    assert.deepEqual(Object.keys(row).sort(), ['games', 'level', 'name', 'rank', 'rating', 'self'])
  assert.doesNotMatch(
    JSON.stringify(board),
    new RegExp(
      [
        a.me.name,
        b.me.name,
        a.me.id,
        b.me.id,
        code,
        'never-publish-this',
        'password',
        'token',
        'hash',
        '@',
      ].join('|'),
    ),
  )
  winner.send('logout')
  restart()
  const after = winner.send('login', { name: winner.me.name, password: winner.password }).me
  assert.deepEqual(after.career, before.career)
  assert.deepEqual(after.achievements, before.achievements)
  winner.send('profile', { name: winner.me.name, bio: '', showRankName: true })
  assert.equal(guest.send('leaderboard').rows[0].name, winner.me.name)
  // Model a pre-ratings database. Replaying archived hands must not double-count stats.
  db.exec(
    "DELETE FROM finishes; DELETE FROM store WHERE k='career-v1'; UPDATE entities SET body=json_remove(body,'$.career') WHERE kind='users'",
  )
  restart()
  restart()
  assert.equal(winner.send('finishes').length, 1)
  assert.equal(winner.send('home').me.career.rating, 1004)
  assert.equal(winner.send('home').me.stats.hands, 1)
  a.send('close', { code })
  winner.send('deleteProfile', { password: winner.password })
  assert.equal(guest.send('leaderboard').total, 1)
  assert.equal(db.prepare('SELECT count(*) AS n FROM finishes WHERE id=?').get(winner.me.id).n, 0)
})
test('Tied ratings, all pages, provisional levels, and bot-only practice never grant free rating', (t) => {
  const users = Object.fromEntries(
    Array.from({ length: 57 }, (_, i) => [
      i,
      { name: 'Secret' + i, career: career(), stats: { hands: 1 } },
    ]),
  )
  assert.equal(leaderboard(users, null, 2).rows.length, 7)
  assert.ok(leaderboard(users, null, 1).rows.every((x) => x.rank === 1))
  assert.equal(level({ ...career(), rated: 5, rating: 1200 }), 'Platinum')
  const f = fixture(),
    p = f.client('Solo')
  const { code } = p.send('create', setup)
  p.send('bot', { code })
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const h = p.send('deal', { code }).hand
  let v = h
  for (let i = 0; i < 4 && !v.done; i++) {
    if (v.players[v.actor].id === p.me.id)
      p.send('act', { code, number: v.number, turn: v.turn, type: 'fold' })
    else {
      now += 3000
      f.tick()
    }
    v = p.send('room', { code }).hand
  }
  assert.equal(p.send('home').me.career.rating, 1000)
  assert.equal(p.send('home').me.career.games, 1)
})

test('A v0.3 room keeps the legacy link and gains one permanent five-character invite', () => {
  const { db, a, b, code, restart } = ring()
  const legacy = '0123456ABCDE'
  const room = JSON.parse(
    db.prepare("SELECT body FROM entities WHERE kind='rooms' AND id=?").get(code).body,
  )
  room.code = legacy
  db.prepare("UPDATE entities SET id=?,body=? WHERE kind='rooms' AND id=?").run(
    legacy,
    JSON.stringify(room),
    code,
  )
  db.exec("DELETE FROM store WHERE k='career-v1'")
  restart()
  const invite = a.send('room', { code: legacy }).invite
  assert.match(invite, /^[A-Z0-9]{5}$/)
  assert.equal(b.send('room', { code: invite }).code, legacy)
  restart()
  assert.equal(a.send('room', { code: legacy }).invite, invite)
  assert.equal(b.send('room', { code: invite }).hasAccess, true)
})

test('All-in side pot and split pot winners table every live card. Hidden cards cannot leak to observers.', () => {
  const { r } = hand()
  delete r.hand
  r.seats[0].stack = 30
  const h = start(r, () => 0)
  const push = () =>
    act(r, h.players[h.actor].id, {
      number: h.number,
      turn: h.turn,
      type: h.bet < 100 ? 'raise' : 'call',
      amount: 100,
    })
  while (!h.done) push()
  assert.ok(h.results.some((w) => w.label.startsWith('Side pot')))
  assert.ok(
    view(h, 'spectator').players.every((p) => p.disclosure === 'required' && p.cards.every(Boolean)),
  )
  const other = hand()
  other.h.players.forEach((p, i) => {
    p.cards = [2 + i + 'D', 2 + i + 'C']
  })
  other.h.deck = ['AS', 'KS', 'QS', 'JS', '10S']
  while (!other.h.done) other.play()
  assert.equal(other.h.results.length, 3)
  assert.ok(other.h.players.every((p) => p.disclosure === 'required'))
})
