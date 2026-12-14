import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { vote, start, act } from '../engine.js'

test('Two-run vote respects consent and keeps a shared flop', () => {
  for (const allow of [false, true]) {
    const r = {
      seats: [0, 1].map((id) => ({ id, stack: 200, pos: id, name: 'tester' })),
      cfg: { game: 'nlh', sb: 5, bb: 10, twice: true },
      count: 0,
    }
    const h = start(r, () => 0)
    for (const type of ['call', 'call', 'raise', 'call']) {
      act(r, h.players[h.actor].id, { type, turn: h.turn, number: 1, amount: 190 })
    }
    assert.deepEqual(h.vote, [0, 1])
    vote(r, 0, true)
    vote(r, 1, allow)
    assert.equal(h.done, true)
    assert.equal(h.second.length, allow ? 5 : 0)
    if (allow) assert.deepEqual(h.board.slice(0, 3), h.second.slice(0, 3))
    assert.equal(r.seats[0].stack + r.seats[1].stack, 400)
  }
})

test('Real API · registration, private access, duplicate play, restart, showdown and replay permissions', async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'ddpoker-test-'))
  let proc, origin
  async function boot() {
    proc = spawn(process.execPath, ['server.js'], {
      env: { ...process.env, HOST: '127.0.0.1', DD_DATA: folder, PORT: '0' },
      windowsHide: true,
    })
    proc.stderr.pipe(process.stderr)
    const [out] = await once(proc.stdout, 'data')
    origin = out.toString().trim().split(' ').at(-1)
  }
  async function close() {
    const stopped = once(proc, 'exit')
    proc.kill()
    await stopped
  }
  t.after(close)
  await boot()
  function client() {
    let cookie = ''
    return async function request(op, body = {}) {
      const res = await fetch(origin + '/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ ...body, op }),
      })
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie
      const json = await res.json()
      if (!res.ok) throw Error(json.error)
      return json.data
    }
  }
  const [one, two, third] = [client(), client(), client()]
  const password = 'sample-test-4321'
  const a = (await one('register', { name: 'Player_A', password })).me
  await assert.rejects(two('register', { name: 'player_a', password }), /taken/)
  const b = (await two('register', { name: 'Player_B', password })).me
  await third('register', { name: 'Player_C', password })
  const config = {
    name: 'Test table',
    size: 2,
    sb: 5,
    bb: 10,
    stack: 1000,
    clock: 45,
    bank: 10,
    ante: 0,
    min: 0,
    max: 0,
    bomb: 0,
    level: 5,
    game: 'nlh',
    observe: true,
    approval: true,
    password: 'tablecode',
  }
  const { code } = await one('create', config)
  assert.equal((await third('home')).rooms.length, 0)
  await assert.rejects(two('join', { code, pos: 1, stack: 1000, password: 'wrong' }))
  const pending = await two('join', { code, pos: 1, stack: 1000, password: 'tablecode' })
  assert.equal(pending.hasAccess, false)
  assert.equal(pending.pending.length, 1)
  await one('approve', { code, id: b.id })
  await assert.rejects(two('deal', { code }), /Host only/)
  const dealt = await one('deal', { code })
  const seen = await third('observe', { code, password: 'tablecode' })
  assert.ok(seen.hand.players.every((p) => p.cards.every((v) => v === null)))
  assert.ok(!seen.hand.deck)
  const bSeat = dealt.hand.players.find((p) => p.id === b.id)
  assert.deepEqual(bSeat.cards, [null, null])
  const aCards = dealt.hand.players.find((p) => p.id === a.id).cards
  await close()
  await boot()
  let h = (await one('room', { code })).hand
  assert.deepEqual(h.players.find((p) => p.id === a.id).cards, aCards)
  while (!h.done) {
    const next = h.players[h.actor].id === a.id ? one : two
    const msg = { code, type: 'call', turn: h.turn, number: h.number }
    h = (await next('act', msg)).hand
    await assert.rejects(next('act', msg), /turn has passed/)
  }
  assert.equal(
    h.players.reduce((s, p) => s + p.stack, 0),
    2000,
  )
  await assert.rejects(third('replay', { code, number: 1 }), /No access/)
  assert.equal((await two('history')).length, 1)
  assert.equal((await one('replay', { code, number: 1 })).board.length, 5)
  for (const p of h.players.filter((x) => x.disclosure === 'hidden')) {
    const player = p.id === a.id ? one : two
    await player('disclose', { code, number: h.number, show: false })
  }
  await assert.rejects(one('deal', { code }), /show or muck/)
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, h.showUntil - Date.now() + 30)))
  await one('deal', { code })
  h = (await two('room', { code })).hand
  const who = h.players[h.actor].id === a.id ? one : two
  await who('act', { type: 'fold', code, number: 2, turn: h.turn })
  assert.deepEqual((await one('replay', { code, number: 2 })).players.find((p) => p.id === b.id).cards, [
    null,
    null,
  ])
  await one('close', { code })
  await assert.rejects(two('room', { code }), /unavailable/)
})
