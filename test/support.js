import { DatabaseSync } from 'node:sqlite'
import { scryptSync, randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { buildService, schema } from '../service.js'
export const setup = {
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
export function fixture() {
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
  function client(name, scoped = false) {
    const password = randomBytes(16).toString('hex')
    const req = { scoped, headers: {}, socket: { remoteAddress: name } }
    const res = {
      setHeader(k, v) {
        assert.match(v, /HttpOnly.*Secure/)
        req.lastCookie = v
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
    tick: () => service.tick(),
    next: () => service.nextAlarm(),
    restart() {
      service = boot()
    },
    db,
  }
}
