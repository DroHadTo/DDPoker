import { DatabaseSync } from 'node:sqlite'
import { scryptSync, randomBytes } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildService, schema } from '../service.js'
const setup = {
  size: 10,
  sb: 5,
  bb: 10,
  stack: 100,
  clock: 30,
  bank: 20,
  ante: 0,
  min: 0,
  max: 0,
  bomb: 0,
  level: 1,
  game: 'nlh',
  name: 'Freezeout',
}
function fixture() {
  const db = new DatabaseSync(':memory:')
  db.exec(schema)
  db.atomic = (fn) => {
    db.exec('BEGIN')
    try {
      const out = fn()
      db.exec('COMMIT')
      return out
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  const boot = () =>
    buildService(
      db,
      (s, t) => scryptSync(s, t, 32),
      () => {},
      true,
    )
  let service = boot()
  function client(name) {
    const password = randomBytes(16).toString('hex')
    const req = { headers: {}, socket: { remoteAddress: name } }
    const res = {
      setHeader(k, v) {
        assert.match(v, /HttpOnly.*Secure/)
        req.headers.cookie = v.split(';')[0]
      },
    }
    const send = (op, input = {}) => {
      const a = { ...input, op }
      const context = { ...req }
      service.prepare(a, context)
      return service.processRequest(a, context, res)
    }
    const me = send('register', { name, password }).me
    return { me, send, req, password }
  }
  return {
    client,
    restart() {
      service = boot()
    },
    db,
  }
}
test('Profile disclosure, club code, private note, inbox, moderation, secure sign-out and one-use recovery', () => {
  const { client } = fixture()
  const a = client('Alpha'),
    b = client('Beta'),
    c = client('Gamma')
  const target = a.me.id
  a.send('profile', { name: 'Alpha', bio: 'private-biography' })
  a.send('friend', { name: 'Beta' })
  b.send('friend', { name: 'Alpha' })
  a.send('note', { id: b.me.id, msg: 'private-observation' })
  a.send('dm', { id: b.me.id, msg: 'friend-message' })
  a.send('report', { id: b.me.id, msg: 'moderator-only' })
  assert.doesNotMatch(JSON.stringify(b.send('home')), /private-|moderator-only/)
  assert.doesNotMatch(JSON.stringify(c.send('home')), /private-|moderator-only|friend-message/)
  assert.throws(() => c.send('moderate', { id: target, ban: true }))
  const club = a.send('club', { name: 'Group' }).clubs[0]
  const { code } = a.send('create', { ...setup, club: club.key })
  assert.throws(() => b.send('room', { code }))
  b.send('joinClub', { key: club.key })
  assert.doesNotMatch(JSON.stringify(b.send('home')), /private-|moderator-only/)
  assert.throws(() => b.send('join', { code, stack: 101, pos: 1 }))
  b.send('join', { code, stack: 100, pos: 1 })
  b.send('leave', { code })
  assert.equal(b.send('room', { code }).hasAccess, false)
  assert.throws(() => a.send('recovery', { password: 'not-the-password' }))
  const { key } = a.send('recovery', { password: a.password })
  assert.doesNotMatch(JSON.stringify(a.send('home')), new RegExp(key))
  const reset = { name: 'Alpha', password: randomBytes(20).toString('hex'), key }
  a.send('reset', reset)
  assert.equal(a.send('home').me, null)
  assert.throws(() => a.send('reset', reset))
  a.send('login', reset)
  a.send('logout')
  assert.equal(a.send('home').me, null)
})
test('11 separate users, registration cap, scoped chat and hand privacy persist across restart', () => {
  const { client, restart } = fixture()
  const all = Array.from({ length: 12 }, (_, i) => client('Player' + i))
  const [host] = all
  assert.throws(() => host.send('create', { ...setup, size: 11 }))
  const { code } = host.send('create', { ...setup, field: 11, tourney: true, public: true })
  for (const b of all.slice(1, 11)) b.send('join', { code, stack: 100 })
  assert.throws(() => all[11].send('join', { code, stack: 100 }))
  const event = host.send('deal', { code }).event
  assert.deepEqual(event.sizes, [6, 5])
  const remote = all.find((p) => event.entries.some((x) => x.id === p.me.id && x.table !== event.table))
  host.send('chat', { code, msg: 'table-one' })
  restart()
  const other = remote.send('room', { code })
  assert.ok(!other.chat.length)
  assert.equal(
    other.hand.players.some((p) => p.id === host.me.id),
    false,
  )
  assert.equal(other.hand.players.filter((p) => p.cards[0]).length, 1)
  assert.equal(host.send('room', { code }).chat[0].msg, 'table-one')
  assert.throws(() => host.send('deal', { code }))
  assert.throws(() => host.send('stack', { code, amount: 200, id: host.me.id }))
  assert.throws(() => host.send('kick', { code, id: remote.me.id }))
  assert.throws(() => host.send('close', { code }))
  assert.throws(() => host.send('bot', { code }))
})

test('Non-shared profile photo and presence are hidden, avatar metadata is removed', async () => {
  const { cleanJpeg } = await import('../privacy.js')
  const bytes = Buffer.from(
    'ffd8ffe1000b507269766174652121ffc00011080100010003012200021101031101ffda0008010100003f00112233ffd9',
    'hex',
  )
  const clean = cleanJpeg(bytes)
  assert.ok(!clean.includes('Private'))
  assert.throws(() => cleanJpeg(Buffer.from('not a picture')))
  const f = fixture()
  const a = f.client('PlayerOne'),
    b = f.client('PlayerTwo')
  const profile = a.send('profile', { name: a.me.name, bio: 'secret', pic: bytes.toString('base64') }).me
  const { code } = a.send('create', setup)
  const view = b.send('join', { code, pos: 1, stack: 100 })
  assert.equal(view.seats[0].pic, '')
  assert.equal(view.seats[0].online, undefined)
  assert.ok(!JSON.stringify(view).includes(profile.pic))
  assert.ok(!JSON.stringify(view).includes('secret'))
  const stored = f.db.prepare('SELECT pic FROM accounts WHERE id=?').get(a.me.id).pic
  assert.ok(!Buffer.from(stored).includes('Private'))
  a.send('profile', { name: a.me.name, bio: 'secret', sharePic: true })
  assert.equal(b.send('room', { code }).seats[0].pic, profile.pic)
})

test('Account deletion revokes sessions and removes private records', () => {
  const f = fixture()
  const p = f.client('Departure')
  const id = p.me.id
  p.send('profile', { name: p.me.name, bio: 'private account' })
  assert.throws(() => p.send('deleteProfile', { password: 'incorrect' }))
  p.send('deleteProfile', { password: p.password })
  f.restart()
  assert.equal(p.send('home').me, null)
  assert.throws(() => p.send('login', { name: p.me.name, password: p.password }))
  assert.equal(f.db.prepare('SELECT id FROM accounts WHERE id=?').get(id), undefined)
  assert.equal(f.db.prepare("SELECT id FROM entities WHERE kind='users' AND id=?").get(id), undefined)
})
