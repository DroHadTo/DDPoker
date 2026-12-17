import { connected, stop, joinCall, toggleMedia } from './call.js'
import icons from './icons.js'
const mount = location.pathname.startsWith('/games/DDPoker') ? '/games/DDPoker' : ''
const entry = mount || '/'
const $ = (s) => document.querySelector(s)
const app = $('#app'),
  modal = $('dialog')
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const fmt = (n) => Number(n).toLocaleString('en-US')
const money = (n) => (n > 0 ? '+' : '') + fmt(n)
const game = (k) => ({ nlh: 'Hold’em', plo: 'Omaha', hilo: 'Omaha Hi/Lo' })[k]
const icon = (k, size = 21) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${
    icons[k]
      ?.map(
        ([tag, attrs]) =>
          `<${tag} ${Object.entries(attrs)
            .map(([a, v]) => a + '="' + v + '"')
            .join(' ')}/>`,
      )
      .join('') || ''
  }</svg>`
function sprite(x, y, w, h, cls = '', alt = '') {
  return `<i class="sprite ${cls}" role="img" aria-label="${esc(alt)}" style="aspect-ratio:${w}/${h};background-size:${409600 / w}% ${409600 / h}%;background-position:${(x * 100) / (4096 - w)}% ${(y * 100) / (4096 - h)}%"></i>`
}
const chip = (i) => sprite(1966, 34 + (i % 7) * 135, 128, 128, 'chip', 'Poker chip')
const card = (v) =>
  v
    ? sprite(
        26 +
          312 *
            ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].indexOf(v.slice(0, -1)),
        2368 + 432 * 'SHCD'.indexOf(v.at(-1)),
        300,
        420,
        'card',
        v,
      )
    : sprite(26, 1442, 300, 420, 'card', 'Face down')
const cards = (a, best) => {
  const pick = new Set(best || [])
  return `<div class="cards">${a
    .map((v) => {
      if (!v) return card(v)
      const suit = '♠♥♣♦'['SHCD'.indexOf(v.at(-1))]
      return card(v).replace(
        'class="sprite card"',
        `class="sprite card face ${pick.has(v) ? 'best ' : ''}${'♥♦'.includes(suit) ? 'redSuit' : ''}" data-rank="${esc(v.slice(0, -1))}" data-suit="${suit}"`,
      )
    })
    .join('')}</div>`
}
const mark = () => sprite(30, 1891, 65, 58, 'mark', 'Doginal Dogs')
const BOT_TIERS = ['easy', 'medium', 'hard']
const botName = (p) => 'Bot ' + (p.pos + 1)
const botLabel = (level) => ({ easy: 'Easy', medium: 'Medium', hard: 'Hard' })[level] || 'Medium'
const botLevelOf = (p) => (p.level === 'easy' || p.level === 'hard' ? p.level : 'medium')
const avatar = (p) =>
  p.bot
    ? `<span class="avatar bot">${icon('Dices')}</span>`
    : `<img alt="${p.pic ? esc(p.name) : 'Gary'}" class="avatar" src="${p.pic ? mount + '/pic/' + p.id + '?v=' + p.pic : mount + '/art/gary.gif'}">`
const btn = (action, label = '', ic = '', cls = '', title = '') =>
  `<button type="button" data-do="${esc(action)}" class="${cls}" ${title ? 'title="' + esc(title) + '" aria-label="' + esc(title) + '"' : ''}>${ic ? icon(ic) : ''}${label}</button>`
const submit = (s, k = '', cls = 'green wide') =>
  `<button type="submit" class="${cls}">${k ? icon(k) : ''}${s}</button>`
const input = (name, label, value = '', extra = '', type = 'text') =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`
const num = (n, l, v, min = 0, max = 10000000) =>
  input(n, l, v, `required min="${min}" max="${max}" step="1" inputmode="numeric"`, 'number')
const toggle = (n, l, on) =>
  `<label class="switch">${l}<input type="checkbox" name="${n}" ${on ? 'checked' : ''}></label>`
const empty = (s) => `<p class="empty">${s}</p>`
const nav = [
  ['Lobby', 'House'],
  ['My Tables', 'Table2'],
  ['Tournaments', 'Trophy'],
  ['Leaderboard', 'Trophy'],
  ['Clubs', 'Club'],
  ['Friends', 'UsersRound'],
  ['Profile', 'UserRound'],
  ['Statistics', 'ChartNoAxesColumn'],
  ['Hand History', 'GalleryVerticalEnd'],
  ['Replays', 'CirclePlay'],
  ['Settings', 'Settings'],
]
let H = {},
  u,
  r,
  page = 'Lobby',
  historyRows = [],
  pic,
  filter = 'all',
  clubKey = '',
  busy = false,
  rev = 0,
  skew = 0,
  lastTurn = '',
  replay,
  index = 0,
  showAuth = true
let sound = localStorage.sound !== 'off',
  ac,
  chatOpen = false
document.body.classList.toggle('reduce', localStorage.motion === 'off')
const route = () =>
  location.hash
    .slice(1)
    .toUpperCase()
    .match(/^T\/([A-Z0-9]{5}|[A-F0-9]{12})$/)?.[1]
let messageTimer
function toast(t) {
  const el = modal.open
    ? modal.querySelector('.notice') || modal.appendChild(document.createElement('p'))
    : $('#toast')
  if (modal.open) el.className = 'notice'
  el.textContent = t
  el.classList.add('on')
  clearTimeout(messageTimer)
  messageTimer = setTimeout(() => {
    el.classList.remove('on')
    if (el.classList.contains('notice')) el.remove()
  }, 3500)
}
function ping() {
  if (!sound || !ac) return
  const o = ac.createOscillator(),
    g = ac.createGain()
  o.connect(g)
  g.connect(ac.destination)
  o.frequency.value = 660
  g.gain.value = 0.055
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.32)
  o.start()
  o.stop(ac.currentTime + 0.34)
}
function popup(title, body, key = '') {
  modal.innerHTML = `<div class="row"><h2 id="title">${title}</h2>${btn('dismiss', '', 'X', 'flat', 'Close')}</div>${body}`
  modal.dataset.key = key
  modal.showModal()
}
async function api(op, params = {}) {
  const response = await fetch(mount + '/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...params, op }),
  })
  if (response.status === 429)
    throw Error(
      'Please slow down and try again in ' +
        (Number(response.headers.get('Retry-After')) || 10) +
        ' seconds.',
    )
  const result = await response.json()
  if (result.viewer && u && u.id !== result.viewer) {
    clearPrivate()
    location.reload()
    throw Error('Account changed.')
  }
  if (result.error) throw Error(result.error)
  skew = result.now - Date.now()
  return result.data
}
let stream
let reconnectDelay = 2500
function subscribe(code, changedAccess = false) {
  if (
    !(stream instanceof WebSocket) ||
    stream.readyState !== 1 ||
    (!changedAccess && stream.subscribed === code)
  )
    return
  stream.send(code)
  stream.subscribed = code
}
function clearPrivate() {
  stop()
  stopEquity()
  modal.close()
  modal.innerHTML = ''
  stream?.close()
  stream = null
  historyRows = []
  ladder = null
  finishRows = []
  finishPage = 0
  replay = null
  r = null
  u = null
  pic = undefined
  H = {}
  page = 'Lobby'
  app.replaceChildren()
}
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    clearPrivate()
    refresh().catch(() => auth())
  }
})
const changes = typeof BroadcastChannel === 'function' ? new BroadcastChannel('ddpoker-auth') : null
if (changes)
  changes.onmessage = () => {
    rev++
    clearPrivate()
    refresh().catch(() => auth())
  }
function home(data) {
  if (u && u.id !== data.me?.id) clearPrivate()
  H = data
  u = data.me
  subscribe(r?.code || route() || '')
  if (!u) {
    stream?.close()
    stream = null
  } else if (!stream && location.protocol === 'https:') {
    const ws = (stream = new WebSocket('wss://' + location.host + mount + '/stream'))
    ws.onopen = () => {
      if (stream !== ws) return
      reconnectDelay = 2500
      subscribe(r?.code || route() || '')
      sync()
    }
    ws.onmessage = () => setTimeout(sync, 40)
    ws.onclose = () => {
      if (stream === ws) {
        stream = null
        const delay = reconnectDelay
        reconnectDelay = Math.min(delay * 2, 60000)
        setTimeout(() => {
          if (u && !stream) home(H)
        }, delay)
      }
    }
  } else if (!stream && window.EventSource) {
    stream = new EventSource(mount + '/stream')
    stream.onmessage = (ev) => {
      if (!r || ev.data === 'update' || ev.data === r.code) setTimeout(sync, 65)
    }
  }
}
function header() {
  return `<header>${btn('go:Lobby', mark() + 'DDPoker', '', 'brand flat')}<div class="tools">${u ? `<span class="status"><i></i>${H.online} online</span>${btn('sound', '', sound ? 'Volume2' : 'VolumeX', 'flat hideSmall', 'Sound')}${btn('alerts', '', 'Bell', 'flat bell ' + (u.alerts.length ? 'alert' : ''), 'Notifications')}${btn('go:Profile', avatar(u) + '<span>' + esc(u.name) + '</span>' + icon('ChevronDown', 16), '', 'flat account', 'Profile')}` : btn('publicRanks', 'Leaderboard', 'Trophy', 'flat gold')}</div></header>`
}
function menu(list) {
  return list
    .map(([s, ic]) =>
      btn('go:' + s, '<span>' + s + '</span>', ic, (s === page ? 'active ' : '') + 'nav'),
    )
    .join('')
}
function frame(html) {
  app.innerHTML =
    header() +
    `<div class="shell"><aside>${menu(nav)}</aside><main>${html}</main></div>` +
    (!['Create Table', 'Table'].includes(page)
      ? `<footer>${menu([nav[0], nav[1], ['Friends', 'UsersRound'], ['More', 'Ellipsis']])}</footer>`
      : '')
}
function photo() {
  return `<div class="photo">${avatar(u || {})}<label class="upload">${icon('Image', 17)} Upload photo<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" id="file"></label>${btn('gary', 'Use Gary', '', 'flat gold')}</div>`
}
function auth() {
  pic = undefined
  app.innerHTML =
    header() +
    `<main class="auth"><div class="intro"><div class="eyebrow">DOGINAL DOGS</div><h1>The Lounge</h1><p>${route() ? 'Sign in to return to your invitation.' : 'A private poker night with friends.'}</p></div>
  <div class="access panel"><div class="tabs">${btn('register', 'Create account', '', showAuth ? 'selected' : '')}${btn('login', 'Sign in', '', !showAuth ? 'selected' : '')}</div>
  <form id="auth">${input('name', 'Username', '', 'required minlength="3" maxlength="18" autocomplete="username" pattern="[A-Za-z0-9_]+" placeholder="' + (showAuth ? 'Choose a username' : 'Your username') + '"')}
  ${input('password', 'Password', '', 'required minlength="8" maxlength="128" placeholder="At least 8 characters" autocomplete="' + (showAuth ? 'new' : 'current') + '-password"', 'password')}
  ${showAuth ? photo() + '<small>Your photo is private. Ratings appear under a public alias by default.</small>' : ''}
  ${submit(showAuth ? 'Create account' : 'Sign in', 'LogIn')}<small>Free play chips only · No cash value</small><div class="buttons">${btn('privacy', 'Privacy', '', 'flat gold')}${!showAuth ? btn('reset', 'Recover account', '', 'flat gold') : ''}</div></form></div></main>`
}
function listRooms(rooms) {
  return rooms.length
    ? `<div class="tableList"><div class="grid labels"><b>Table</b><b>Game</b><b>Blinds</b><b>Seats</b><b></b></div>
  ${rooms
    .map((t, i) => {
      const c = t.cfg,
        full = t.seats >= (c.field || c.size),
        done = c.tourney && t.started
      return `<div class="grid trow">${chip([3, 5, 1, 2][i % 4])}<strong>${esc(c.name)}${t.locked ? ' ' + icon('Lock', 14) : ''}${c.tourney ? ' ' + icon('Trophy', 15) : ''}</strong><span>${game(c.game)}</span><span>${c.sb}/${c.bb}</span><span>${t.seats}/${c.field || c.size}</span>${btn('room:' + t.code, t.sat ? 'Return' : done ? 'View' : full ? (c.tourney ? 'Full' : 'Waitlist') : 'Join', '', full && !t.sat ? 'outline' : 'green')}</div>`
    })
    .join('')}</div>`
    : ''
}
function friends() {
  return `<div class="row"><h2>Friends</h2>${btn('addFriend', '', 'UserRoundPlus', 'flat', 'Add friend')}</div>
  ${u.requests.map((p) => `<div class="row">${esc(p.name)} ${btn('accept:' + p.name, 'Accept', '', 'green')}${btn('decline:' + p.id, '', 'X', 'flat', 'Decline')}</div>`).join('')}
  ${u.friends.map((p) => `<div class="friend">${avatar(p)}${btn('player:' + p.id, `<span>${esc(p.name)}<small class="status ${p.online ? '' : 'off'}" ${p.online == null ? 'hidden' : ''}><i></i>${p.online == null ? '' : p.online ? 'Online' : 'Offline'}</small></span>`, '', 'flat')}${btn('dm:' + p.id, '', 'MessageCircle', 'flat', 'Chat')}</div>`).join('') || empty('Add a friend by username to chat or invite them to play.')}
  ${btn('addFriend', 'Add friend', 'Plus', 'outline wide')}`
}
function watchList() {
  const games = H.broadcasts || []
  const group = (isPublic, title) => {
    const tables = games.filter((t) => t.public === isPublic)
    return (
      '<section class="liveGroup"><h3>' +
      title +
      ' <span>' +
      tables.length +
      '</span></h3>' +
      (tables
        .map(
          (t) => `<div class="liveGame">${icon(isPublic ? 'Globe2' : 'Lock', 18)}
        <div><strong>${esc(t.name)}</strong><small>${game(t.game)} · ${t.tourney ? 'Tournament' : 'Ring'} · ${t.seats} players${t.tables > 1 ? ' · ' + t.tables + ' tables' : ''}</small></div>
        ${btn('spectate:' + t.key, 'Watch', 'Eye', 'outline')}</div>`,
        )
        .join('') ||
        '<small>No live ' + (isPublic ? 'public' : 'private') + ' games right now.</small>') +
      '</section>'
    )
  }
  return (
    '<section class="liveLobby"><h2><i></i>Watch live</h2><small>Watch the action and revealed cards. Private seats still require an invitation.</small>' +
    group(true, 'Public games') +
    group(false, 'Private games') +
    '</section>'
  )
}
async function spectate(key, desk = 1) {
  const next = await api('watch', { key, table: desk })
  stop()
  modal.close()
  window.history.replaceState(null, '', entry)
  r = next
  page = 'Table'
  subscribe(r.code)
  table()
  scrollTo(0, 0)
}
function browser() {
  const publicRooms = H.rooms.filter(
    (t) =>
      t.cfg.public &&
      (filter === 'all' ||
        (filter === 'open'
          ? !(t.started && t.cfg.tourney) && t.seats < (t.cfg.field || t.cfg.size)
          : t.cfg.game === filter)),
  )
  const mine = H.rooms.filter((t) => t.sat)
  return `${publicRooms.some((t) => !t.sat && !t.cfg.approval && !t.cfg.tourney && !t.locked && t.seats < t.cfg.size) ? '<div class="buttons">' + btn('quick', 'Find an open table', 'Play', 'outline') + btn('practice', 'Practice', 'Dices', 'flat') + '</div>' : ''}${mine.length ? '<div class="row"><h2>My Tables</h2></div>' + listRooms(mine) : ''}
  <div class="row"><h2>Public Tables</h2>${btn('filter', filter === 'all' ? 'Filters' : filter === 'open' ? 'Open seats' : game(filter), 'SlidersHorizontal', 'flat')}</div>
  ${listRooms(publicRooms.filter((x) => !x.sat)) || `<div class="void">${sprite(3218, 1158, 416, 252, 'stack', 'Chips')}<div><h3>${filter === 'all' ? (mine.length ? 'No other public tables' : 'No public tables yet') : 'No matching tables'}</h3><p>${filter === 'all' ? 'Start a game or try a private practice hand.' : 'Change your filters to see more tables.'}</p>${filter === 'all' ? btn('practice', 'Practice with bots', 'Dices', 'outline') : btn('filter:all', 'Clear filters', '', 'outline')}</div></div>`}`
}
function lobby() {
  frame(`<section class="hero"><div><div class="eyebrow">DOGINAL DOGS</div><h1>The Lounge</h1></div>
  <div class="cta">${btn('new', 'Create Table', 'Plus', 'green')}${btn('joinCode', 'Join Table', 'LogIn', 'outline')}</div></section>
  <section class="dashboard"><div id="browser">${browser()}${watchList()}</div><div class="social">${friends()}</div></section>`)
}
function head(title) {
  return `<div class="heading">${btn('go:Lobby', 'Lobby', 'ArrowLeft', 'flat')}<h1>${title}</h1></div>`
}
// Blind levels live in a small editable list. A preset only seeds the list; the
// host can still add, duplicate or delete any level.
let levels = null
const PRESETS = {
  standard: (sb, bb) => [
    { sb, bb, minutes: 10 },
    { sb: sb * 2, bb: bb * 2, minutes: 10 },
    { sb: sb * 4, bb: bb * 4, minutes: 10 },
    { sb: sb * 8, bb: bb * 8, minutes: 10 },
    { sb: sb * 16, bb: bb * 16 },
  ],
  turbo: (sb, bb) => [
    { sb, bb, minutes: 5 },
    { sb: sb * 2, bb: bb * 2, minutes: 5 },
    { sb: sb * 4, bb: bb * 4, minutes: 5 },
    { sb: sb * 8, bb: bb * 8, minutes: 5 },
    { sb: sb * 16, bb: bb * 16 },
  ],
  hands: (sb, bb) => [
    { sb, bb, hands: 10 },
    { sb: sb * 2, bb: bb * 2, hands: 10 },
    { sb: sb * 4, bb: bb * 4, hands: 10 },
    { sb: sb * 8, bb: bb * 8, hands: 10 },
    { sb: sb * 16, bb: bb * 16 },
  ],
}
function levelRow(l, i, n) {
  return `<div class="levelRow" data-level="${i}">
  <b class="levelNo">${i + 1}</b>
  <label>SB<input type="number" data-field="sb" min="0" max="100000000" step="1" inputmode="numeric" value="${l.sb}"></label>
  <label>BB<input type="number" data-field="bb" min="1" max="100000000" step="1" inputmode="numeric" value="${l.bb}"></label>
  <label>Ante<input type="number" data-field="ante" min="0" max="100000000" step="1" inputmode="numeric" value="${l.ante || 0}"></label>
  <label>Minutes<input type="number" data-field="minutes" min="0" max="600" step="1" inputmode="numeric" value="${l.minutes || 0}"></label>
  <label>Hands<input type="number" data-field="hands" min="0" max="1000" step="1" inputmode="numeric" value="${l.hands || 0}"></label>
  <span class="levelTools">${btn('levelCopy:' + i, '', 'Copy', 'flat', 'Duplicate this level')}${i > 0 ? btn('levelUp:' + i, '', 'ArrowLeft', 'flat', 'Move up') : ''}${i < n - 1 ? btn('levelDown:' + i, '', 'ArrowRight', 'flat', 'Move down') : ''}${n > 1 ? btn('levelDel:' + i, '', 'Trash2', 'flat', 'Remove level') : ''}</span>
  </div>`
}
function blindEditor() {
  if (!levels) levels = PRESETS.standard(5, 10)
  return `<fieldset class="blinds"><legend>Blind schedule</legend>
  <div class="blindTop"><small>Each level ends after its minutes or hands, whichever comes first. The final level repeats until the game ends.</small></div>
  <div id="levels">${levels.map((l, i) => levelRow(l, i, levels.length)).join('')}</div>
  <div class="buttons levelActions">${btn('levelAdd', 'Add level', 'Plus', 'outline')}${btn('levelPreset:standard', 'Standard', '', 'flat', 'Time levels, doubling blinds')}${btn('levelPreset:turbo', 'Turbo', '', 'flat', 'Faster time levels')}${btn('levelPreset:hands', 'Per hands', '', 'flat', 'End each level after a hand count')}</div>
  <input type="hidden" name="schedule" value="">
  <small class="blindNote">Leave both minutes and hands at 0 only on the last level. Every earlier level needs one or both.</small>
  </fieldset>`
}
function syncLevels() {
  const box = $('#levels')
  if (!box) return
  levels = Array.from(box.querySelectorAll('.levelRow'), (row) =>
    Object.fromEntries(
      Array.from(row.querySelectorAll('[data-field]'), (el) => [el.dataset.field, +el.value || 0]),
    ),
  )
  const field = box.closest('form')?.querySelector('[name=schedule]')
  if (field) field.value = JSON.stringify(levels)
}
function paintLevels() {
  const box = $('#levels')
  if (!box) return
  box.innerHTML = levels.map((l, i) => levelRow(l, i, levels.length)).join('')
  const field = box.closest('form')?.querySelector('[name=schedule]')
  if (field) field.value = JSON.stringify(levels)
}
function create(tourney = false) {
  page = 'Create Table'
  frame(`<section class="create"><div>${head(tourney ? 'Tournament' : 'Create Table')}
  <form id="create">
  ${input('name', 'Table name', tourney ? 'Friday Freezeout' : 'The Dog House', 'required maxlength="30"')}
  ${
    clubKey
      ? '<strong>Club · ' + esc(H.clubs.find((x) => x.key === clubKey)?.name) + '</strong>'
      : `<fieldset> <legend>Access</legend><div class="tabs">
  <label><input type="radio" name="access" value="private" checked>${icon('Lock')} Private</label>
  <label><input type="radio" name="access" value="public">${icon('Globe2')} Public</label></div></fieldset>`
  }
  <small>All live games can be watched from the lobby. Spectators see table usernames, bets and revealed cards. Private tables restrict who can join.</small>
  <div class="fields"><label>Game<select name="game"><option value="nlh">No-Limit Hold’em</option><option value="plo">Pot-Limit Omaha</option><option value="hilo">Omaha Hi/Lo</option></select></label>
  <fieldset><legend>Seats</legend><div class="step">${btn('size:-1', '', 'Minus', 'flat', 'Fewer seats')}<output id="size">${tourney ? 10 : 6}</output>${btn('size:1', '', 'Plus', 'flat', 'More seats')}</div></fieldset></div>
  <div class="fields trio">${num('sb', 'Small blind', 5, 1, 50000)}${num('bb', 'Big blind', 10, 2, 100000)}${num('stack', 'Starting chips', 1000, 2)}</div>
  ${blindEditor()}
  ${tourney ? `<div class="fields">${num('field', 'Max players', 30, 3, 100)}</div><small>Up to 10 seats per table. Players move automatically between rounds.</small>` : ''}
  ${toggle('approval', 'Host approval', true)}
  <details><summary>Advanced settings ${icon('ChevronDown')}</summary><div class="options">
  ${input('password', 'Optional table password', '', 'minlength="4" maxlength="50" autocomplete="off"', 'password')}
  <div class="fields">${num('clock', 'Turn seconds · 0 off', 30, 0, 600)}${num('bank', 'Time bank (s)', 30, 0, 300)}</div>
  <div class="fields">${num('hold', 'Showdown hold seconds · 0 auto', 0, 0, 120)}${tourney ? '' : ''}</div>
  ${tourney ? '' : '<small>Ring games allow one buy-in per account. No top-ups or stack edits.</small>'}
  <div class="fields">${num('min', 'Min buy-in · 0 fixed', 0)}${num('max', 'Max buy-in · 0 fixed', 0)}</div>
  <div class="fields">${num('ante', 'Ante', 0, 0, 100000)}${num('bomb', 'Bomb pot every N hands', 0, 0, 100)}</div>
  ${toggle('auto', 'Automatic next hand', true)}${toggle('reveal', 'Show all showdown hands')}${toggle('straddle', 'Forced straddle · 3+ seats')}${toggle('double', 'Double board')}${toggle('twice', 'Run it twice · unanimous vote')}${toggle('bounty', '7-2 showdown bounty · 1 BB each')}${toggle('rabbit', 'Rabbit hunting')}${tourney ? '<input type="hidden" name="tourney" value="yes">' : toggle('tourney', 'Tournament freezeout', false)}
  ${!tourney ? num('field', 'Tournament entries · 2–100', 10, 2, 100) : ''}
  <small>Freezeouts lock entries after the first deal, use equal stacks and automatic hands. The last blind level repeats until one player holds every chip. No refills.</small>
  </div></details>
  <div class="submitbar">${submit(tourney ? 'Create tournament' : 'Create Table', 'Plus')}</div></form></div>
  <div class="preview"><div class="square">${floor()}<div id="model"></div></div><h3 id="caption"></h3><p>Invite friends after creating your table.</p></div></section>`)
  preview()
}
function floor() {
  return `<div class="floor">${Array.from({ length: 12 }, (_, i) => sprite(2114 + (i % 4) * 492, 20 + Math.floor(i / 4) * 372, 480, 360)).join('')}</div>`
}
function felt() {
  return `<div class="felt">${sprite(173, 184, 1630, 797, 'cloth', 'Poker table')}<b>DDPoker</b></div>`
}
function pos(i, n, preview = false) {
  const a = (Math.PI * 2 * i) / n,
    x = Math.sin(a),
    y = Math.cos(a)
  const wide =
    n === 10 && !preview
      ? [
          [50, 99],
          [80, 94],
          [96, 70],
          [96, 30],
          [80, 6],
          [50, 1],
          [20, 6],
          [4, 30],
          [4, 70],
          [20, 94],
        ][i]
      : [50 + 46 * x, 50 + 48 * y]
  const mobile =
    n < 7
      ? [50 + 47 * x, 50 + 47 * y]
      : n === 7
        ? [
            [50, 99],
            [98, 80],
            [98, 46],
            [95, 12],
            [5, 12],
            [2, 46],
            [2, 80],
          ][i]
        : n === 8
          ? [
              [50, 99],
              [98, 80],
              [98, 50],
              [98, 20],
              [50, 1],
              [2, 20],
              [2, 50],
              [2, 80],
            ][i]
          : n === 9
            ? [
                [50, 99],
                [98, 85],
                [98, 60],
                [98, 35],
                [98, 10],
                [2, 10],
                [2, 35],
                [2, 60],
                [2, 85],
              ][i]
            : [
                [50, 99],
                [98, 86],
                [98, 62],
                [98, 38],
                [98, 14],
                [50, 1],
                [2, 14],
                [2, 38],
                [2, 62],
                [2, 86],
              ][i]
  // Arrange the side seats in pairs on short landscape screens. Rotate with the viewer.
  const short =
    n === 10
      ? [
          [50, 99],
          [79, 95],
          [99, 78],
          [99, 22],
          [79, 5],
          [50, 1],
          [21, 5],
          [1, 22],
          [1, 78],
          [21, 95],
        ][i]
      : n === 9
        ? [
            [50, 99],
            [78, 95],
            [99, 78],
            [99, 22],
            [67, 3],
            [33, 3],
            [1, 22],
            [1, 78],
            [22, 95],
          ][i]
        : wide
  return `--x:${100 - wide[0]}%;--y:${wide[1]}%;--mx:${100 - mobile[0]}%;--my:${mobile[1]}%;--sx:${100 - short[0]}%;--sy:${short[1]}%`
}
function preview() {
  const n = +$('#size').value,
    f = $('#create').elements
  $('#model').innerHTML =
    felt() +
    Array.from({ length: n }, (_, i) => `<i class="mockseat" style="${pos(i, n)}"></i>`).join('')
  $('#caption').textContent =
    n +
    (f.tourney.value === 'yes' ? ' per table' : ' seats') +
    '   •   ' +
    f.sb.value +
    '/' +
    f.bb.value +
    ' blinds'
}
function config(form) {
  const a = Object.fromEntries(new FormData(form))
  for (const el of form.elements)
    if (el.type === 'number') a[el.name] = +el.value
    else if (el.type === 'checkbox') a[el.name] = el.checked
  if (form.id === 'create' || form.id === 'configure') {
    syncLevels()
    const list = levels?.map((l) => ({ ...l })) || []
    if (list.length) a.schedule = list
  }
  return { ...a, public: a.access === 'public', size: +($('#size')?.value || 6), club: clubKey }
}
function profile() {
  pic = undefined
  return `<form id="profile" class="panel">${photo()}${input('name', 'Username', u.name, 'required maxlength="18"')}${input('bio', 'Private bio', u.bio, 'maxlength="150"')}${toggle('sharePic', 'Show my avatar to players', u.sharePic)}${toggle('sharePresence', 'Show when I’m online', u.sharePresence)}${toggle('showRankName', 'Use my username on the public leaderboard', u.showRankName)}<small>Default public alias · ${esc(u.career.alias)}</small>${toggle('rankPublic', 'List my seasonal rank', u.rankPublic)}${submit('Save profile', 'Check')}${btn('recovery', 'Generate recovery key', 'Lock', 'outline')}${btn('sessions', 'Sign out other devices', '', 'outline')}${btn('privacy', 'Privacy', '', 'flat gold')}${btn('logout', 'Sign out', 'LogOut', 'outline wide')}${btn('erase', 'Delete account', '', 'danger wide')}</form>`
}
let ladder = null,
  finishPage = 0,
  finishRows = []
function pages(action, n, max) {
  if (max <= 1) return ''
  return (
    '<div class="buttons">' +
    (n > 0 ? btn(action + ':' + (n - 1), 'Previous', 'ChevronLeft', 'outline') : '') +
    '<span>' +
    (n + 1) +
    ' / ' +
    max +
    '</span>' +
    (n + 1 < max ? btn(action + ':' + (n + 1), 'Next', 'ChevronRight', 'outline') : '') +
    '</div>'
  )
}
function rankings(data) {
  const self = data.me
  return `<div class="ladder panel"><div class="rankingTop"><div><div class="eyebrow">All time · ${fmt(data.total)} players</div><h2>DDPoker Grand Leaderboard</h2></div>${icon('Trophy', 32)}</div>
 ${self ? `<div class="personalRank"><strong>Your rank · #${fmt(self.rank)}</strong><span>${esc(self.name)} · ${fmt(self.rating)} · ${esc(self.level)}</span></div>` : ''}
 <div class="scoreLine scoreHead"><span>Rank</span><span>Player</span><span>Games</span><span>Rating</span></div>
 ${data.rows.map((p) => `<div class="scoreLine ${p.self ? 'myRank' : ''}"><b>${fmt(p.rank)}</b><span>${esc(p.name)}${p.self ? ' · You' : ''}<small>${esc(p.level)}</small></span><span>${fmt(p.games)}</span><strong>${fmt(p.rating)}</strong></div>`).join('') || empty('The first completed hand will put a player on the board.')}
 ${pages('ranks', data.page, data.pages)}
 <details><summary>How ratings work</summary><p>Start at 1,000. A tournament counts once by final place. At a regular table each hand counts by net chips won or lost. Ties share a place. Your result against each human opponent is compared with the expected result from both ratings. The average difference changes your rating by up to 40 points in tournaments or 8 per regular hand.</p>
 <p>Both public and private games count. Practice counts toward your record. Beating bots earns no rating points. Your level becomes established after five rated results.</p>
 <p>Everyone uses a public alias unless they choose to list their username in Profile. Only your rating, level, rank and game count are published here.</p></details>
 ${u ? btn('go:Statistics', 'My results', 'ChartNoAxesColumn', 'green wide') : ''}</div>`
}
async function showRanks(n = 0) {
  const request = ++rev
  const data = await api('leaderboard', { page: n })
  if (request !== rev) return
  ladder = data
  if (u) {
    page = 'Leaderboard'
    renderPage()
  } else
    app.innerHTML =
      header() +
      '<main class="page publicScores">' +
      btn('backAuth', 'Back to sign in', 'ArrowLeft', 'flat gold') +
      rankings(data) +
      '</main>'
  scrollTo(0, 0)
}
function progressPanel() {
  const c = u.career,
    earned = u.achievements.filter((x) => x.earned).length
  return `<div class="panel career"><div class="rankingTop"><div><div class="eyebrow">Player rating</div><h2>${fmt(c.rating)} · ${esc(u.skill)}</h2></div>${icon('Trophy', 32)}</div>
 <p>${fmt(c.games)} results · ${fmt(c.firsts)} outright firsts · ${fmt(c.titles)} tournament wins against players</p>
 <small>Public name · ${esc(u.showRankName ? u.name : c.alias)}</small>
 ${btn('go:Leaderboard', 'Grand leaderboard', 'Trophy', 'outline wide')}
 <h3>Achievements · ${earned} / ${u.achievements.length}</h3>
 <div class="achievements">${u.achievements.map((x) => `<div class="${x.earned ? 'earned' : ''}">${icon(x.earned ? 'Check' : 'Lock', 17)}<span><strong>${esc(x.title)}</strong><small>${esc(x.goal)}</small></span></div>`).join('')}</div></div>`
}
function finishes() {
  return `<div class="panel career"><h3>My finishes</h3>${finishRows.map((x) => `<div class="finishRow"><span>${x.num ? 'Hand #' + x.num : 'Tournament'}<small>${new Date(x.ended).toLocaleString()}</small></span><strong>#${x.place} / ${x.field}</strong><span>${fmt(x.rating)} <small>${money(x.delta)} pts</small></span></div>`).join('') || empty('Your results will appear here after play.')}
 ${pages('finishes', finishPage, Math.ceil(u.career.games / 25))}</div>`
}

function stats() {
  return `<div class="stats">${[
    ['Hands', u.stats.hands],
    ['Pots won', u.stats.wins],
    ['Best hand net', u.stats.best],
    ['Net chips', u.stats.net],
  ]
    .map(([l, v]) => `<div class="panel">${l}<h2>${fmt(v)}</h2></div>`)
    .join('')}</div>`
}
function renderPage() {
  let html = ''
  if (page === 'Lobby') return lobby()
  if (page === 'Profile') html = profile() + progressPanel()
  if (page === 'Leaderboard' && ladder) html = rankings(ladder)
  if (page === 'Friends') html = friends()
  if (page === 'Statistics') html = progressPanel() + stats() + finishes()
  if (page === 'Settings')
    html = `<div class="panel">${toggle('sound', 'Sound effects', sound)}${toggle('motion', 'Animations', localStorage.motion !== 'off')}${btn('full', 'Toggle fullscreen', 'Maximize', 'outline')}<p>Blocked players</p>${u.blocked.map((p) => btn('unblock:' + p.id, 'Unblock ' + esc(p.name), '', 'outline')).join('') || empty('No players blocked.')}</div>`
  if (page === 'My Tables' || page === 'Tournaments') {
    const t = page === 'Tournaments'
    html =
      `<div class="cta">${btn(t ? 'tourney' : 'new', t ? 'New tournament' : 'Create Table', 'Plus', 'green')}${btn('joinCode', 'Join Table', 'LogIn', 'outline')}</div>` +
      (listRooms(H.rooms.filter((x) => (t ? x.cfg.tourney : x.mine))) ||
        empty(t ? 'Host a freezeout with up to 100 players.' : 'Your open tables will appear here.')) +
      (t ? seasonPanel() : '')
  }
  if (page === 'Settings' && u.moderator)
    html +=
      (H.suspended || [])
        .map((p) => btn('reinstate:' + p.id, 'Reinstate ' + esc(p.name), '', 'outline'))
        .join('') +
      '<h2>Reports</h2>' +
      H.reports
        .map(
          (p) =>
            `<div class="panel"><strong>${esc(p.who)}</strong><p>${esc(p.msg)}</p>${btn('ban:' + p.target, 'Suspend', '', 'danger')}${btn('resolve:' + p.target, 'Resolve', '', 'outline')}</div>`,
        )
        .join('')
  if (page === 'Clubs')
    html =
      `<div class="cta">${btn('club', 'New club', 'Plus', 'green')}${btn('joinClub', 'Join club', 'LogIn', 'outline')}</div>` +
      (H.clubs
        .map(
          (cl) =>
            `<section class="panel"><h2>${esc(cl.name)}</h2><p>Invite code · ${cl.key}</p><p>${cl.people.map((p) => esc(p.name)).join(' · ')}</p><p>${esc(cl.post)}</p><div class="cta">${btn('new:' + cl.key, 'Host table', 'Plus', 'green')}${cl.host === u.id ? btn('announce:' + cl.key, 'Post update', '', 'outline') : ''}</div>${listRooms(H.rooms.filter((t) => t.club === cl.key))}</section>`,
        )
        .join('') || empty('Create a club and share its code with your friends.'))
  if (page === 'Replays' || page === 'Hand History')
    html =
      historyRows
        .map(
          (x, i) =>
            `<div class="row entry"><div><strong>${esc(x.name)} · #${x.number}</strong><small>${game(x.game)} · ${new Date(x.end).toLocaleDateString()}</small></div>${cards(x.cards)}<b>${money(x.net)}</b>${btn('watch:' + i, '', 'CirclePlay', 'outline', 'Replay hand')}</div>`,
        )
        .join('') || empty('Your completed hands will appear here.')
  frame(
    `<section class="page">${page === 'Leaderboard' ? btn('go:Lobby', 'Lobby', 'ArrowLeft', 'flat gold boardBack') : head(page)}${html}</section>`,
  )
}
function seats() {
  const roster = r.event?.round
    ? r.seats
        .slice()
        .sort((a, b) => a.pos - b.pos)
        .map((p, pos) => ({ ...p, pos }))
    : r.seats
  const h = r.hand,
    n = r.event?.round ? roster.length : r.cfg.size,
    at = roster.find((s) => s.id === u.id)?.pos || 0
  return Array.from({ length: n }, (_, i) => {
    const p = roster.find((x) => x.pos === i)
    const ix = h?.players.findIndex((x) => x.id === p?.id),
      a = h?.players[ix]
    const active = a && !h.done && h.actor === ix,
      win = a && h.done && h.results.some((w) => w.id === p.id && !w.refund)
    const blind = a
      ? ix === h.dealer
        ? 'D' + (ix === h.small ? ' / SB' : '')
        : ix === h.small
          ? 'SB'
          : ix === h.big
            ? 'BB'
            : ''
      : ''
    const isMe = p?.id === u.id
    const open =
      a &&
      !a.fold &&
      (h.runoutAt ||
        (h.done &&
          (['required', 'shown'].includes(a.disclosure) || (isMe && a.disclosure === 'hidden'))))
    const stack = a && !h.done ? a.stack : p?.stack
    const status =
      isMe && a?.disclosure === 'hidden'
        ? 'Private'
        : active
          ? isMe
            ? 'Your turn'
            : 'Acting'
          : win
            ? 'Winner'
            : p?.away
              ? 'Away'
              : p?.exit
                ? 'Leaving'
                : a?.fold
                  ? 'Fold'
                  : p?.online === false
                    ? 'Offline'
                    : ''
    const badge =
      a && !h.done
        ? a.fold
          ? 'Fold'
          : a.last && !['SB', 'BB', 'Straddle'].includes(a.last)
            ? a.last
            : a.put
              ? 'Bet ' + fmt(a.put)
              : a.stack === 0
                ? 'All in'
                : a.paid
                  ? 'In ' + fmt(a.paid)
                  : ''
        : ''
    const rank = a?.hand?.[0]?.name
    const target = open ? 'exposed:' + a.id : r.watching ? '' : p?.bot ? 'manage' : 'player:' + p?.id
    return `<div data-chair="${p?.id || ''}" class="seat ${open ? 'up' : ''} ${active ? 'acting' : ''} ${win ? 'won' : ''} ${isMe ? 'self' : ''}" style="${pos((i + n - at) % n, n)}">
    ${
      p
        ? `<button class="player" ${target ? 'data-do="' + target + '"' : 'disabled'} aria-label="${esc(botName(p))}${p.bot ? ' ' + botLabel(p.level) + ' bot' : ''}, ${fmt(stack)} chips left${a ? ', bet ' + fmt(a.put) + ', committed ' + fmt(a.paid) : ''}${rank ? ', ' + esc(rank) : ''}${open ? ', tap to enlarge cards' : ''}">
    ${open ? cards(a.cards, a.hand?.[0]?.cards) : avatar(p)}${blind ? '<em>' + blind + '</em>' : ''}
    <strong>${esc(botName(p))}</strong><b class="balance">${fmt(stack)}</b></button>
    ${p.bot ? '<small class="botTag ' + esc(botLevelOf(p)) + '">' + botLabel(botLevelOf(p)) + '</small>' : ''}
    ${a && !a.fold && !isMe && !h.done && !open ? cards(a.cards) : ''}
    ${a && h.runoutAt && !a.fold ? '<small class="chance" data-odds="' + a.id + '">…</small>' : '<small class="betTag" title="' + esc(a ? 'In pot · ' + fmt(a.paid) : status) + '">' + esc(badge || status) + '</small>'}
    ${rank ? '<small class="rankTag">' + esc(rank) + '</small>' : ''}`
        : r.watching
          ? ''
          : btn('select:' + i, 'Seat ' + (i + 1), 'Plus', 'open')
    }
   </div>`
  }).join('')
}
function canDeal() {
  return r.seats.filter((s) => s.stack > 0 && (r.cfg.tourney || !s.away)).length >= 2
}
function awards(h) {
  const rows = new Map()
  for (const w of h.results) {
    if (w.refund) continue
    const row = rows.get(w.id) || { id: w.id, name: w.name, amount: 0, labels: new Set() }
    row.amount += w.amount
    row.labels.add(!h.showdown ? 'Won by folds' : w.label.replace(/^(Main|Side) pot( [12])? · /, ''))
    rows.set(w.id, row)
  }
  return [...rows.values()]
}
function summaryBar(h) {
  if (!h?.done) return ''
  const rows = awards(h)
  return `<div class="payouts" aria-live="polite">${rows.map((w) => `<button data-do="result" class="award flat">${icon('Trophy', 18)}<span><strong>${esc(w.name)} ${rows.length === 1 ? 'won' : 'wins'} ${fmt(w.amount)}</strong><small>${esc([...w.labels].join(' + '))}</small></span></button>`).join('')}</div>`
}
function board() {
  const h = r.hand
  if (!h)
    return `<div class="waiting"><b>${r.seats.length} / ${r.cfg.size} seated</b><small>${canDeal() ? 'Ready to play' : 'Waiting for players'}</small></div>`
  const contested = h.pot - h.results.reduce((sum, w) => sum + (w.refund ? w.amount : 0), 0)
  const street = h.done ? (h.showdown ? 'Showdown' : 'Hand over') : h.street
  // At showdown, mark the board cards that make the winning hand.
  const winning = new Set()
  if (h.done && h.showdown) {
    const rows = awards(h)
    for (const p of h.players || []) {
      if (!rows.some((w) => w.id === p.id) || !p.hand?.[0]?.cards) continue
      for (const c of p.hand[0].cards) if (h.board.includes(c)) winning.add(c)
    }
  }
  return `<div class="board" data-do="zoom" role="button" tabindex="0" aria-label="Enlarge table cards"><small>${street} · #${h.number}</small><strong class="potTotal"><span class="bankChips">${chip(3)}${contested >= h.bb * 2 ? chip(1) : ''}${contested >= h.bb * 5 ? chip(4) : ''}</span> Pot ${fmt(contested)}</strong>${cards(h.board, [...winning])}${h.second.length ? cards(h.second) : ''}
 ${h.done ? showdownLine(h) : ''}
 </div>`
}
// The winning line names the hand and marks its five cards, so a showdown reads
// without opening a dialog.
function showdownLine(h) {
  const rows = awards(h)
  if (!rows.length) return ''
  const label = rows.map((w) => w.name + ' ' + fmt(w.amount)).join(' · ')
  return `<span class="showdownLine">${icon('Trophy', 15)} ${esc(label)}</span>`
}
function madeHand(h) {
  if (!h?.made?.length) return ''
  return (
    '<span class="madeHand">' +
    h.made
      .map((v, i) => '<span>' + (h.made.length > 1 ? 'B' + (i + 1) + ' · ' : '') + esc(v) + '</span>')
      .join('') +
    '</span>'
  )
}
function controls() {
  const h = r.hand,
    c = r.cfg,
    me = r.seats.find((x) => x.id === u.id),
    host = r.host === u.id
  const playing = h && !h.done,
    p = h?.players.find((x) => x.id === u.id)
  const active = playing && h.players[h.actor]
  let content = ''
  if (r.watching || h?.runoutAt) {
    const subtitle = h?.runoutAt
      ? 'All in · Main pot equity'
      : h.done
        ? r.champion
          ? 'Champion · ' + esc(r.champion)
          : 'Spectating'
        : h.vote
          ? 'Runout vote'
          : esc(active.name) + ' to act'
    return (
      '<div class="buttons"><strong>' +
      subtitle +
      '</strong><b id="clock"></b>' +
      (h.done ? btn('result', 'Result', 'Trophy', 'outline') : '') +
      (r.watching && !h.done ? '<small>Watching</small>' : '') +
      '</div>'
    )
  }
  const choices =
    p?.disclosure === 'hidden' && h?.done
      ? btn('showCards:' + h.number, 'Show cards', 'Eye', 'green') +
        btn('muckCards:' + h.number, 'Muck', '', 'outline')
      : ''
  if (r.champion)
    return (
      '<div class="buttons"><strong>Champion · ' +
      esc(r.champion) +
      '</strong>' +
      choices +
      btn('result', 'Result', 'Trophy', 'outline') +
      '</div>'
    )
  if (!me) {
    if (r.pending.some((q) => q.id === u.id))
      content = 'Request pending ' + btn('cancel', 'Withdraw', '', 'outline')
    else if (!c.tourney || !r.started)
      content = btn(
        'select',
        r.seats.length === c.size ? 'Join waitlist' : 'Take a seat',
        'Plus',
        'green',
      )
  }
  if (r.event?.eliminated) content += '<small class="watching">Eliminated · Spectating</small>'
  if (playing) {
    if (h.vote) {
      content = h.vote.includes(u.id)
        ? 'Run it twice? ' + btn('vote:yes', 'Yes', '', 'green') + btn('vote:no', 'No', '', 'outline')
        : 'Waiting for runout votes'
    } else if (active.id === u.id) {
      const l = h.limits
      content = `<div class="actions">${btn('action:fold', 'Fold', '', 'danger')}${btn('action:call', l.call ? 'Call ' + fmt(l.call) : 'Check', '', 'green')}
    ${l.raise ? btn('raise', h.bet ? 'Raise' : 'Bet', '', 'outline') : ''}
    ${l.raise && l.allIn ? btn('action:all', 'All in', '', 'goldbtn') : ''}
    ${me.bank && h.deadline && !h.usedBank ? btn('action:bank', '+' + me.bank + 's', 'Timer', 'flat', 'Time bank') : ''}</div>`
    } else content += `<strong>${esc(active.name)} to act</strong>`
    content += `<b id="clock"></b>`
  } else {
    if (r.event) {
      content += r.event.eliminated
        ? ''
        : r.event.waiting
          ? 'Waiting for other tables'
          : r.event.merge
            ? 'Merging tables'
            : r.paused
              ? 'Paused'
              : 'Round complete'
    } else if (host) {
      if (canDeal() && !r.nextAt) content += btn('deal', h ? 'Next hand' : 'Start game', 'Play', 'green')
      if (r.seats.length < c.size && !r.started) content += btn('bot', 'Add bot', 'Dices', 'outline')
      if (r.seats.length < c.size) content += btn('invite', 'Invite', 'UserPlus', 'outline')
    } else if (me && !r.nextAt) content += 'Waiting for the host'
    if (choices) content = choices + content.replace('Waiting for the host', '')
    if (h) content += btn('result', 'Result', 'Trophy', 'flat')
    if (h && c.rabbit && !h.showdown && h.board.length < 5 && me)
      content += btn('rabbit', 'Rabbit', '', 'flat')
    if (r.nextAt) content += '<b id="clock"></b>'
  }
  if (r.event && !playing && r.paused && r.hosting?.staff)
    content += btn('pause', 'Resume', 'Play', 'green')
  if (r.event?.eliminated && host && !r.champion)
    content += btn('hosts', 'Manage hosts', 'UsersRound', 'outline')
  // Keep the player's own cards in view at showdown: they are the most useful
  // reference while reading a result, even after a fold.
  const mine = p && (playing || h?.done)
  const label = h?.done
    ? p.hand?.[0]?.name || (p.fold ? 'Folded' : '')
    : ''
  const pocket = mine
    ? '<button data-do="zoom" aria-label="Enlarge your cards and hand rank" class="pocket flat">' +
      cards(p.cards, h?.done ? p.hand?.[0]?.cards : undefined) +
      (label ? '<span class="madeHand"><span>' + esc(label) + '</span></span>' : madeHand(h)) +
      '</button>'
    : ''
  return `${pocket}<div class="buttons">${content}</div>`
}
let calculator, calculation, percentages
function stopEquity() {
  calculator?.terminate()
  calculator = calculation = percentages = null
}
function paintEquity() {
  if (!percentages) return
  for (const el of document.querySelectorAll('[data-odds]')) {
    const i = calculation.ids.indexOf(el.dataset.odds)
    if (i < 0) continue
    const rate = percentages.percent[i]
    el.textContent = (percentages.exact ? '' : '≈') + rate.toFixed(1) + '%'
    el.title =
      'Expected share of main pot · ' +
      (percentages.exact ? 'All possible runouts' : percentages.runs + ' simulations')
  }
}
function equity(h) {
  if (!h?.runoutAt || h.done || !document.querySelector('[data-odds]')) return stopEquity()
  const live = h.players.filter((p) => !p.fold)
  if (!live.some((p) => p.stack === 0) || live.some((p) => !p.cards.every(Boolean))) return stopEquity()
  const request = { game: h.game, board: h.board, second: h.second, hands: live.map((p) => p.cards) }
  const ids = live.map((p) => p.id)
  const key = JSON.stringify([ids, request])
  if (calculation?.key === key) return paintEquity()
  stopEquity()
  calculation = { key, ids }
  const worker = (calculator = new Worker(new URL('./equity.js', import.meta.url), { type: 'module' }))
  worker.onmessage = ({ data }) => {
    if (calculator !== worker || calculation.key !== data.key) return
    percentages = data
    paintEquity()
    worker.terminate()
  }
  worker.onerror = () => {
    if (calculator === worker)
      document.querySelectorAll('[data-odds]').forEach((el) => (el.hidden = true))
  }
  worker.postMessage({ ...request, key })
}
let previousBets = new Map()
function moveChips(h, same) {
  const pot = $('.arena .bankChips')
  if (!pot) return
  const center = pot.getBoundingClientRect()
  function flight(id, amount, toPlayer = false) {
    const seat = $('.arena [data-chair="' + id + '"] .balance')
    if (!seat || amount <= 0) return
    const rect = seat.getBoundingClientRect()
    const x = rect.left + rect.width / 2 - center.left - center.width / 2
    const y = rect.top + rect.height / 2 - center.top - center.height / 2
    const colors = [1000, 500, 100, 25, 10, 5, 1]
    let stack = []
    for (let i = 0; i < colors.length; i++)
      while (amount >= colors[i] && stack.length < 5) {
        amount -= colors[i]
        stack.push(6 - i)
      }
    stack.forEach((color, i) => {
      const node = document.createElement('span')
      node.className = 'movingChip'
      node.setAttribute('aria-hidden', 'true')
      node.innerHTML = chip(color)
      node.style.left = center.left + center.width / 2 + 'px'
      node.style.top = center.top + center.height / 2 + 'px'
      document.body.append(node)
      const seatFrame = { transform: 'translate(' + x + 'px,' + y + 'px) scale(.8)', opacity: 0.35 }
      const potFrame = { transform: 'translate(0,0) scale(1)', opacity: 1 }
      const frames = [
        seatFrame,
        {
          transform: 'translate(' + (x * 0.56 + 5 * i) + 'px,' + (y * 0.56 - 14) + 'px) scale(1.12)',
          opacity: 1,
        },
        potFrame,
      ]
      const animation = node.animate(toPlayer ? frames.reverse() : frames, {
        duration: 540,
        delay: 35 * i + (toPlayer ? 680 : 0),
        fill: 'backwards',
        easing: 'ease-in-out',
      })
      animation.finished.catch(() => {}).finally(() => node.remove())
    })
  }
  for (const p of h.players) {
    const delta = p.paid - (same ? previousBets.get(p.id) || 0 : 0)
    if (delta > 0 && (same || h.turn <= 1)) flight(p.id, delta)
  }
  if (h.done && same && !lastDone) {
    for (const w of h.results) flight(w.id, w.amount, true)
  }
}
let lastHand = '',
  lastStage = -1,
  lastPot = 0,
  lastDone = false
function animateTable(h) {
  if (!h) return
  const key = r.code + '-' + h.number
  if (
    !document.body.classList.contains('reduce') &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    moveChips(h, key === lastHand)
    const anim = (s, frames, duration = 350) =>
      document.querySelectorAll(s).forEach((node, i) =>
        node.animate(frames, {
          duration,
          delay: i * 43,
          fill: 'backwards',
          easing: 'cubic-bezier(.15,.7,.25,1)',
        }),
      )
    if (key !== lastHand)
      anim('.game .card', [
        { opacity: 0, transform: 'translateY(-38px) rotate(-12deg)' },
        { opacity: 1, transform: 'none' },
      ])
    if (h.stage > lastStage || key !== lastHand)
      anim('.board .card:nth-child(n+' + (h.stage > 1 ? h.stage + 2 : 1) + ')', [
        { transform: 'perspective(300px) rotateY(90deg)' },
        { transform: 'perspective(300px) rotateY(0deg)' },
      ])
    if (lastPot !== h.pot)
      anim('.board .chip', [
        { transform: 'translateY(25px) scale(1.5)', opacity: 0.3 },
        { transform: 'none', opacity: 1 },
      ])
    if (!lastDone && h.done)
      anim(
        '.won .player',
        [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
        650,
      )
  }
  previousBets = new Map(h.players.map((p) => [p.id, p.paid]))
  lastHand = key
  lastStage = h.stage
  lastPot = h.pot
  lastDone = h.done
}
let lastOffice = ''
function hostSummary() {
  const e = r.hosting
  if (!e) return ''
  const partners = e.people.filter((p) => e.coHosts.includes(p.id))
  const labels = partners.map((p) => (p.id === u.id ? 'You' : esc(p.name))).join(', ')
  const isHost = r.host === u.id
  const warning = e.takeoverAt ? '<small class="handoff" aria-live="polite"></small>' : ''
  return `<section class="hostSummary"><div class="hostTop"><div><small class="gold">Tournament host</small><strong>${esc(r.owner)}${isHost ? ' (you)' : ''}</strong></div>
  ${isHost && !r.champion ? btn('hosts', 'Manage hosts', 'UsersRound', 'outline') : ''}</div>
  ${labels ? '<small>Co-hosts · ' + labels + '</small>' : ''}${warning}
  ${e.change ? '<small class="roleNews">' + esc(e.change.message) + '</small>' : ''}</section>`
}
function updateHandoff() {
  if (!r?.hosting?.takeoverAt) return
  const left = Math.max(0, Math.ceil((r.hosting.takeoverAt - Date.now() - skew) / 1000))
  document.querySelectorAll('.handoff').forEach((el) => {
    el.textContent = left
      ? 'Waiting for host · Handoff in ' + left + 's'
      : 'Waiting for an eligible player to reconnect'
  })
}
function hostPanel() {
  if (!r.hosting || r.host !== u.id || r.champion) {
    modal.close()
    return
  }
  const e = r.hosting
  const candidates = e.people.filter((p) => p.id !== u.id)
  const rows = candidates
    .map((p) => {
      const table = r.event.entries.find((x) => x.id === p.id)?.table
      const out = r.event.places.some((x) => x.id === p.id)
      const label = [
        e.coHosts.includes(p.id) ? 'Co-host' : 'Player',
        out ? 'Eliminated' : table ? 'Table ' + table : 'Registered',
      ].join(' · ')
      return `<div class="hostCandidate"><div><strong>${esc(p.name)}</strong><small>${label}</small></div>${btn('role:' + p.id, 'Manage', '', 'outline')}</div>`
    })
    .join('')
  popup(
    'Manage hosts',
    `<p class="hostHelp">Co-hosts can review entries, start the tournament, pause and resume. Only the host can change roles.</p>
 <div class="succession">After 90 seconds without a host check-in, a connected co-host takes over. Otherwise, the longest-connected active player takes over. Keep this game open in the foreground.</div>
 <div class="hostList">${rows || empty('Invite a player to your tournament to assign a role.')}</div>`,
    'hosts',
  )
}
function rolePanel(id) {
  const e = r.hosting,
    p = e?.people.find((x) => x.id === id)
  if (!p || r.host !== u.id || r.champion) {
    modal.close()
    return
  }
  const co = e.coHosts.includes(id)
  popup(
    'Tournament role',
    `<div class="hostIdentity"><strong>${esc(p.name)}</strong><small>${co ? 'Co-host' : 'Player'} · ${esc(r.cfg.name)}</small></div>
 <p>${co ? 'Removing this role leaves their seat and chips unchanged.' : 'A co-host can approve entries, start play, pause and resume.'}</p>
 ${btn((co ? 'uncohost:' : 'cohost:') + id, co ? 'Remove co-host' : 'Make co-host', 'UsersRound', 'outline wide')}
 <p>Transferring ownership gives this player full host controls. You keep your current seat or spectator view.</p>
 ${btn('transfer:' + id, 'Transfer host', 'UserPlus', 'green wide')}${btn('hosts', 'Back to hosts', 'ArrowLeft', 'flat gold wide')}`,
    'role',
  )
  modal.dataset.player = id
}
function standings() {
  const e = r.event
  if (!e) return ''
  return `<div class="standings"><div class="row"><strong>${e.round ? 'Round ' + e.round : 'Registration'}</strong><b>${e.remaining} / ${e.round ? e.registered : e.capacity} players</b></div>
 ${e.tables ? '<small>' + e.sizes.map((v, i) => 'Table ' + (i + 1) + ' · ' + v).join('　') + '</small>' : ''}
 ${!r.champion ? e.entries.map((p, i) => `<div class="finisher ${p.id === u.id ? 'gold' : ''}"><span>${i + 1}</span><b>${esc(p.name)}</b><span>${p.table ? 'T' + p.table : ''}</span><span>${fmt(p.stack)}</span></div>`).join('') : ''}
 ${e.places.map((p) => `<div class="finisher"><span>${p.place}</span><b>${esc(p.name)}</b><span></span><span>${p.place === 1 ? 'Winner' : 'Out'}</span></div>`).join('')}</div>`
}
function registration() {
  const e = r.event,
    host = r.host === u.id,
    me = r.seats.some((p) => p.id === u.id)
  return `<section class="signup"><div class="panel"><div class="eyebrow">FREEZEOUT</div><h2>${esc(r.cfg.name)}</h2>
 <p>${r.cfg.size} seats per table · ${fmt(r.cfg.stack)} starting chips</p>
 <p>Seats are drawn at the start. Tables balance between rounds and merge automatically.</p>
 ${hostSummary()}
 <div class="buttons">${r.hosting?.staff ? btn('deal', 'Start tournament', 'Play', 'green') + (host && r.seats.length < e.capacity ? btn('bot', 'Add bot', 'Dices', 'outline') : '') : ''}
 ${me ? btn('leave', 'Withdraw', '', 'outline') : btn('select', 'Register', 'Plus', 'green')}${btn('invite', 'Invite', 'UserPlus', 'outline')}</div>
 ${r.pending.length ? btn('manage', 'Requests · ' + r.pending.length, 'Bell', 'outline wide') : ''}
 ${standings()}</div></section>`
}
function seasonPanel() {
  return `<div class="panel"><div class="row"><h2>Season · ${H.season}</h2>${icon('Trophy')}</div>
 <p>Public freezeouts with at least four human players and no bots earn one point per opponent outlasted, plus five for the winner. Show your rank in Profile.</p>
 ${H.ranking.map((p, i) => `<div class="row"><b>${i + 1}　${esc(p.name)}</b><span>${fmt(p.points)} pts</span></div>`).join('') || empty('No published results this month.')}</div>`
}
function quickSeat() {
  const best = H.rooms
    .filter(
      (t) =>
        t.cfg.public && !t.cfg.approval && !t.cfg.tourney && !t.locked && !t.sat && t.seats < t.cfg.size,
    )
    .sort((a, b) => b.seats - a.seats)[0]
  return best ? openRoom(best.code) : toast('No open public seats. Create a table or try practice.')
}
function privacy() {
  popup(
    'Your privacy',
    `<p>Any signed-in player can watch live public and private games. Viewers see table usernames, chip counts, betting actions and revealed cards. Private games restrict joining. Spectators cannot see chat, profiles, room codes or hidden hands. Your bio and notes stay private. Photos, presence and the seasonal list are opt-in. The public leaderboard shows a random alias, rating, rank, level and game count. You can choose to list your username instead.</p>
 <p>Table members see chat. Friends receive the messages you send. Anyone with a table invitation can request a seat. Set a password or require approval for private games.</p>
 <p>The operator stores credentials as salted hashes, session hashes, game history, photos, messages and reports. Direct messages are not end-to-end encrypted. Do not share private details in them. Optional calls can expose your network address to other participants.</p>
 <p>Use a unique password. Generate a recovery key in Profile and store it privately.</p>`,
  )
}
function table() {
  const c = r.cfg,
    h = r.hand
  if (connected() && !r.seats.some((s) => s.id === u.id)) stop()
  const changed = r.hosting?.change
  const announce =
    changed && lastOffice.startsWith(r.code + '-') && lastOffice !== r.code + '-' + changed.version
  lastOffice = r.code + '-' + (changed?.version || 0)
  const myTurn =
    h && !h.done && !h.vote && !h.runoutAt && h.players[h.actor].id === u.id
      ? h.number + '-' + h.turn
      : ''
  if (myTurn && myTurn !== lastTurn) ping()
  lastTurn = myTurn
  const lv = r.blinds
  const levelText = lv
    ? lv.levels
      ? 'L' + (lv.level + 1) + '/' + lv.levels
      : c.tourney
        ? 'L' + (lv.level + 1)
        : ''
    : ''
  const details = `<small>${r.hosting?.takeoverAt ? 'Host away · ' : ''}${r.event?.tables ? 'T' + r.event.table + ' · ' : ''}${game(c.game)}${r.paused ? ' · Paused' : ''}</small>${r.blinds ? '<span id="blindClock"></span>' : ''}`
  app.innerHTML = `<main class="game ${chatOpen ? 'chatting' : ''}"><div class="roomhead">${btn('go:Lobby', '', 'ArrowLeft', 'flat', 'Lobby')}<div><h2>${esc(c.name)}</h2>${details}</div>
 <div class="blindsNow" aria-live="polite">${levelText ? `<b class="levelTag">${levelText}</b>` : ''}<span class="blindTag">${fmt(h?.sb || lv?.sb || c.sb)} / ${fmt(h?.bb || lv?.bb || c.bb)}</span>${(h?.ante || lv?.ante) ? `<span class="anteTag">Ante ${fmt(h?.ante || lv?.ante)}</span>` : ''}${(c.schedule || c.tourney) && r.hasAccess ? btn('blinds', '', 'Timer', 'flat', 'Blind schedule') : ''}</div>
 <div class="tools">${r.watching ? '<span class="onAir">● Live</span>' + (r.event?.tables > 1 ? btn('tables', 'T' + r.event.table, 'Table2', 'outline', 'Choose table') : '') : r.hasAccess ? (c.tourney ? btn('standings', '', 'Trophy', 'flat', 'Standings') : btn('call', '', 'Phone', 'flat', 'Voice and video') + btn('invite', '', 'UserPlus', 'flat', 'Invite friends')) + btn('chat', '', 'MessagesSquare', chatOpen ? 'flat on' : 'flat', chatOpen ? 'Close chat' : 'Table chat') + btn('log', '', 'History', 'flat', 'Log and ledger') + btn('manage', r.pending.length ? String(r.pending.length) : '', 'Settings', 'outline', 'Table options') : ''}</div></div>
 ${
   !r.watching && r.hasAccess && r.event && !r.started
     ? registration()
     : r.hasAccess
       ? `<div class="tableWrap"><section class="stage" data-size="${r.event?.round ? r.seats.length : c.size}">${floor()}<div class="arena">${felt()}${board()}${seats()}</div></section>${chatOpen ? chatDock() : ''}</div>
 ${summaryBar(h)}<section class="tray">${controls()}</section>`
       : `<section class="joinback"><div class="panel"><h1>${esc(c.name)}</h1><p>${details}</p>
 <p>Hosted by ${esc(r.owner)} · ${r.seats.length}/${c.field || c.size} entered</p>
 <p>${c.approval ? 'Host approval required' : 'Open seating'} · ${c.clock ? c.clock + ' seconds per turn' : 'No clock'}</p>${rules()}
 ${r.broadcast ? btn('spectate:' + r.broadcast, 'Watch table', 'Eye', 'flat gold') : ''}
 ${r.pending.length ? `<p>${r.pending[0].pos < 0 ? 'On the waitlist' : 'Waiting for host approval'}</p>${btn('cancel', 'Withdraw request', '', 'outline wide')}` : c.tourney && (r.started || r.seats.length >= (c.field || c.size)) ? empty(r.started ? 'Registration closed.' : 'Tournament full.') : joinForm()}
 </div></section>`
 }</main>`
  if (modal.open) {
    if (modal.dataset.key === 'raise' && modal.dataset.turn !== myTurn) modal.close()
    if (modal.dataset.key === 'standings') modal.querySelector('.standings').outerHTML = standings()
    const scroll = modal.scrollTop
    if (modal.dataset.key === 'manage' && !modal.querySelector('input:focus')) manage()
    if (modal.dataset.key === 'hosts') hostPanel()
    if (modal.dataset.key === 'role') rolePanel(modal.dataset.player)
    if (modal.dataset.key === 'zoom') {
      if (modal.dataset.hand !== String(h?.number)) modal.close()
      else zoomCards(h)
    }
    if (modal.dataset.key === 'result') {
      if (modal.dataset.hand !== String(h?.number)) modal.close()
      else resultPanel(h)
    }
    modal.scrollTop = scroll
  }
  if (chatOpen) chatFeed()
  if (announce) toast(changed.message)
  animateTable(h)
  updateClock()
  equity(h)
}
function rules() {
  const c = r.cfg
  const levels = c.schedule
    ? 'Blind schedule · ' + c.schedule.length + ' levels'
    : c.tourney
      ? 'Freezeout · ' + c.level + ' min levels'
      : 'Ring game'
  return `<small>${[levels, c.schedule && c.schedule[0] && c.schedule[0].ante ? 'Ante ' + c.schedule[0].ante : c.ante && 'Ante ' + c.ante, c.double && 'Double board', c.twice && 'Run it twice vote', c.bounty && '7-2 bounty', c.reveal && 'All showdowns tabled', 'Live spectators · table usernames and revealed cards', c.straddle && 'Straddle', c.bomb && 'Bomb pot every ' + c.bomb, c.rabbit && 'Rabbit hunting'].filter(Boolean).join(' · ')}</small>`
}
function joinForm(preferred) {
  const c = r.cfg
  if (r.returnStack === 0) return empty('No chips left at this table. Join a new game to play again.')
  const fixed = r.returnStack ?? (c.min === c.max ? c.stack : undefined)
  const spots = Array.from({ length: c.field || c.size }, (_, i) => i).filter(
    (i) => !r.seats.some((p) => p.pos === i),
  )
  return `<form id="join">${!c.tourney && spots.length ? '<label>Seat<select name="pos">' + spots.map((i) => `<option value="${i}" ${i === preferred ? 'selected' : ''}>Seat ${i + 1}</option>`).join('') + '</select></label>' : ''}
 ${fixed !== undefined ? '<div>' + (r.returnStack ? 'Your remaining chips' : 'Starting chips') + ' · <strong>' + fmt(fixed) + '</strong><input type="hidden" name="stack" value="' + esc(fixed) + '"></div>' : num('stack', 'Free chips · ' + c.min + ' to ' + c.max, c.stack, c.min, c.max)}
 ${c.tourney ? '' : '<small>One buy-in per account. If you leave, you keep your remaining chips here.</small>'}
 ${r.locked && !r.hasAccess ? input('password', 'Table password', '', 'required', 'password') : ''}
 ${submit(spots.length ? (c.approval ? 'Request seat' : 'Take seat') : 'Join waitlist', 'LogIn')}</form>`
}
function manage() {
  const me = r.seats.find((x) => x.id === u.id),
    host = r.host === u.id,
    playing = r.hand && !r.hand.done,
    staff = host || r.hosting?.staff
  popup(
    'Table options',
    `<p>${esc(r.cfg.name)} · ${r.cfg.public ? 'Public' : 'Private'} · ${r.cfg.clock ? r.cfg.clock + 's turns' : 'No timer'}</p>${rules()}
 ${hostSummary()}
 ${r.pending
   .map(
     (
       q,
     ) => `<div class="row">${esc(q.name)} · ${fmt(q.stack)} ${q.pos < 0 ? 'waiting' : 'seat ' + (q.pos + 1)}
 ${staff ? btn('approve:' + q.id, 'Accept', '', 'green') + btn('deny:' + q.id, '', 'X', 'flat', 'Decline') : btn('cancel', 'Cancel', '', 'outline')}</div>`,
   )
   .join('')}
 ${staff ? `<div class="buttons">${!r.champion && (!r.event || r.started) ? btn('pause', r.paused ? 'Resume' : 'Pause after hand', r.paused ? 'Play' : 'Pause', 'outline') : ''}${!r.cfg.tourney && !playing ? btn('configure', 'Rules', 'Settings', 'outline') : ''}${host && !playing && (!r.event || !r.started || r.champion) ? btn('close', 'End table', '', 'danger') : ''}</div>` : ''}
 ${me && (!r.event || !r.started) ? `<div class="buttons">${!r.cfg.tourney ? btn('away', me.away ? 'Return' : 'Sit out', '', 'outline') : ''}${btn('leave', me.exit ? 'Stay seated' : playing ? 'Leave after hand' : 'Leave seat', '', 'outline')}</div>` : ''}
 ${r.seats.map((p) => `<div class="friend">${avatar(p)}<strong>${esc(botName(p))}</strong>${p.bot ? '<small class="botTag ' + esc(botLevelOf(p)) + '">' + botLabel(botLevelOf(p)) + '</small>' : ''}${host && p.id !== u.id && (!r.event || !r.started) ? btn('editSeat:' + p.id, 'Manage', '', 'flat') : ''}</div>`).join('')}`,
    'manage',
  )
}
// A seat panel for hosts: bot difficulty before the first hand, plus removal.
function editSeatPanel(id) {
  const p = r.seats.find((s) => s.id === id)
  if (!p) return toast('Seat unavailable.')
  const levels =
    p.bot && !r.started
      ? `<div class="botPicks tight">${BOT_TIERS
          .map(
            (lv) =>
              btn(
                'botLevel:' + p.id + '|' + lv,
                botLabel(lv),
                '',
                botLevelOf(p) === lv ? 'green' : 'outline',
                'Set ' + botLabel(lv) + ' difficulty',
              ),
          )
          .join('')}</div><small>A bot keeps its difficulty for the whole session.</small>`
      : ''
  popup(
    esc(botName(p)) + (p.bot ? ' · ' + botLabel(botLevelOf(p)) : ''),
    `${levels}<div class="buttons">${!p.bot ? (r.event ? btn('role:' + p.id, 'Host roles', '', 'outline') : btn('transfer:' + p.id, 'Make host', '', 'outline')) : ''}${btn('kick:' + p.id, 'Remove', '', 'danger')}</div>`,
    'editSeat',
  )
}
function chatFeed() {  const feed = $('#chatFeed')
  if (!feed) return
  const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40
  feed.innerHTML =
    r.chat
      .map(
        (m) =>
          `<p class="${m.from === u.id ? 'mine' : ''}"><b>${esc(m.from === u.id ? 'You' : m.name)}</b>${esc(m.msg)}</p>`,
      )
      .join('') || empty('Say hello to the table.')
  if (atBottom) feed.scrollTop = feed.scrollHeight
}
// Chat shares the viewport with the table instead of covering it: a docked side
// column on wide screens and a short lower drawer on phones.
function chatDock() {
  return `<aside class="chatDock" aria-label="Table chat"><div class="chatTop"><strong>Table chat</strong>${btn('chat', '', 'X', 'flat', 'Close chat')}</div>
  <div id="chatFeed" class="feed" aria-live="polite"></div>
  <form id="chat"><label class="srOnly" for="chatMsg">Message</label><input id="chatMsg" name="msg" required maxlength="250" autocomplete="off" placeholder="Message the table"><button type="submit" class="green" aria-label="Send message">${icon('Send')}</button></form></aside>`
}
// A hand log that survives the next deal: the current hand's events plus the
// stored recap of the previous one, with every revealed hand and payout.
function handLog(h, recap) {
  const section = (x, label) => {
    if (!x) return ''
    const events = (x.events || []).map((e) => `<div class="line">${esc(e.text)}</div>`).join('')
    const results = (x.results || [])
      .map(
        (w) =>
          `<div class="line">${esc(w.name)} ${w.refund ? 'returned' : '+' + fmt(w.amount)} · ${esc(w.label)}</div>`,
      )
      .join('')
    const shown = (x.players || [])
      .filter((p) => p.cards?.some(Boolean) && !p.fold)
      .map((p) => `<div class="line">${esc(p.name)} · ${cards(p.cards)}</div>`)
      .join('')
    return `<section class="handRecap"><h3>${label} #${x.number} · ${esc(x.street || '')}</h3>
    ${x.board?.length ? '<div class="review">' + cards(x.board) + (x.second?.length ? cards(x.second) : '') + '</div>' : ''}
    ${results}${shown}${events ? '<details><summary>Action by action</summary>' + events + '</details>' : ''}</section>`
  }
  return `${section(recap, 'Last hand')}${section(h?.done ? h : null, 'This hand')}${!h?.done && !recap ? empty('Completed hands will appear here.') : ''}`
}
function ledger() {
  const h = r.hand
  popup(
    'Log & ledger',
    `${handLog(h, h?.recap)}
 <h3>Session chips</h3><small>Net includes stacks and committed chips until the hand settles.</small>
 <table><tr><th>Player</th><th>In</th><th>Out</th><th>Stack</th><th>Net</th></tr>
 ${r.ledger
   .map((v) => {
     const s = (r.event?.entries || r.seats).find((p) => p.id === v.id)?.stack || 0
     return `<tr><td>${esc(v.name)}</td><td>${v.input}</td><td>${v.out}</td><td>${s}</td><td>${money(v.out + s - v.input)}</td></tr>`
   })
   .join('')}</table>
 ${btn('csv', 'Export ledger', 'FileDown', 'outline')}`,
  )
}
function replayFrame() {
  const ev = replay.events[index]
  popup(
    'Hand #' + replay.number,
    `<div class="review">${cards(ev.board)}${cards(ev.second)}<p>${esc(ev.text)}</p><small>Pot ${ev.pot}</small></div>
 <div class="row">${btn('step:-1', '', 'ChevronLeft', 'outline', 'Back')} ${index + 1} of ${replay.events.length} ${btn('step:1', '', 'ChevronRight', 'outline', 'Next')}</div>
 ${replay.players.map((p) => `<div class="row entry">${esc(p.name)} ${cards(p.id === u.id || index === replay.events.length - 1 ? p.cards : p.cards.map(() => null))} <b>${index === replay.events.length - 1 ? money(p.stack - p.initial) : ''}</b></div>`).join('')}`,
  )
}
function updateClock() {
  updateHandoff()
  const clock = $('#blindClock')
  if (clock && r?.blinds) {
    const b = r.blinds
    const next = b.next
    const time = b.left > 0 ? Math.ceil(b.left / 1000) : 0
    const label =
      time > 0
        ? Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0')
        : b.hands > 0
          ? b.hands + (b.hands === 1 ? ' hand' : ' hands')
          : ''
    clock.textContent = next
      ? (r.frozenAt ? 'Paused · ' : '') +
        'Next ' +
        fmt(next.sb) +
        '/' +
        fmt(next.bb) +
        (label ? ' · ' + label : '')
      : (r.frozenAt ? 'Paused · ' : '') + 'Final level'
    clock.title = next
      ? 'Level ' + (b.level + 2) + ' blinds ' + fmt(next.sb) + '/' + fmt(next.bb)
      : 'Final level'
  }
  const deal = $('.tray [data-do=deal]')
  if (deal && r?.waitUntil) {
    const left = Math.ceil((r.waitUntil - Date.now() - skew) / 1000)
    deal.disabled = left > 0
    deal.textContent = left > 0 ? 'Next hand · ' + left + 's' : 'Next hand'
  }
  const el = $('#clock')
  if (!el || !r) return
  const time = r.hand?.runoutAt || r.hand?.deadline || r.nextAt
  el.textContent = time
    ? (r.nextAt ? 'Next in ' : r.hand?.runoutAt ? 'Deal in ' : '') +
      Math.max(0, Math.ceil((time - Date.now() - skew) / 1000)) +
      's'
    : ''
}
setInterval(updateClock, 250)
async function refresh() {
  const version = ++rev
  const data = await api('home')
  if (version !== rev) return
  home(data)
  if (location.hash === '#leaderboard') {
    r = null
    return showRanks()
  }
  if (page === 'Leaderboard') page = 'Lobby'
  if (!u) {
    auth()
    return
  }
  if (route()) {
    try {
      const room = await api('room', { code: route() })
      if (version !== rev) return
      r = room
      if (room.invite !== route()) window.history.replaceState(null, '', entry + '#t/' + room.invite)
      subscribe(room.code)
      page = 'Table'
      table()
      return
    } catch (e) {
      toast(e.message)
      window.history.replaceState(null, '', entry)
    }
  }
  if (page === 'Table' || page === 'Create Table') page = 'Lobby'
  r = null
  renderPage()
}
async function go(s) {
  modal.close()
  stop()
  if (s === 'More') return popup('More', `<div class="more">${menu(nav.slice(2))}</div>`)
  rev++
  r = null
  stopEquity()
  page = s
  window.history.replaceState(null, '', entry)
  if (page === 'Leaderboard') window.history.replaceState(null, '', entry + '#leaderboard')
  if (page === 'Statistics') {
    finishPage = 0
    finishRows = await api('finishes', { page: 0 })
  }
  if (['Hand History', 'Replays'].includes(page)) historyRows = await api('history')
  await refresh()
  scrollTo(0, 0)
}
function openRoom(code) {
  modal.close()
  if (route() !== code) window.history.pushState(null, '', entry + '#t/' + code)
  return refresh()
}
window.onpopstate = () => {
  stop()
  modal.close()
  refresh().catch((e) => toast(e.message))
}
function simple(key, title, content, label) {
  popup(title, `<form id="${key}">${content}${submit(label)}</form>`)
}
async function send(op, a = {}) {
  const d = await api(op, { code: r?.code, ...a })
  if (op === 'chat') {
    r = d
    table()
    $('#chat')?.reset()
    $('#chatMsg')?.focus()
    return
  }
  modal.close()
  if (op === 'logout') {
    clearPrivate()
    changes?.postMessage('changed')
  }
  if (d.closed || op === 'logout') return go('Lobby')
  if (d.me) {
    home(d)
    if (page === 'Table') table()
    else renderPage()
    return
  }
  if (d.cfg) {
    r = d
    // Joining can authorize a subscription that the server declined on the invite screen.
    subscribe(r.code, op === 'join')
    table()
  }
}
function msgs(id) {
  const p = u.friends.find((x) => x.id === id)
  if (!p) return
  popup(
    esc(p.name),
    `<div id="dmfeed" class="feed"></div><form id="dm"><input type="hidden" name="id" value="${id}">${input('msg', 'Message', '', 'required maxlength="300"')}${submit('Send', 'Send')}</form>`,
    'dm',
  )
  fillDm(id)
}
function fillDm(id) {
  $('#dmfeed').innerHTML = u.inbox
    .filter((m) => [m.from, m.to].includes(id))
    .map(
      (m) =>
        `<p><b>${m.from === u.id ? 'You' : esc(u.friends.find((x) => x.id === id)?.name)}</b> ${esc(m.msg)}</p>`,
    )
    .join('')
  $('#dmfeed').scrollTop = $('#dmfeed').scrollHeight
}
function zoomCards(h, focus) {
  if (!h) return
  const self = h.players.find((p) => p.id === u.id)
  popup(
    'Hand #' + h.number,
    `<div class="enlarged">
 ${h.players
   .filter((p) => p.id !== u.id && !p.fold && p.cards.every(Boolean))
   .sort((a, b) => Number(b.id === focus) - Number(a.id === focus))
   .map((p) => '<h3>' + esc(p.name) + '</h3>' + cards(p.cards))
   .join('')}
 ${self ? '<h3>Your cards' + (self.fold ? ' · Folded' : '') + '</h3>' + cards(self.cards) : ''}
 ${h.board.length ? '<h3>Board</h3>' + cards(h.board) : ''}
 ${h.second.length ? '<h3>Second board</h3>' + cards(h.second) : ''}
 ${h.done ? btn('result', 'Hand result', 'Trophy', 'outline wide') : h.runoutAt ? '<p class="oddsNote">All-in equity is your expected share of the main pot, including ties and split boards. ≈ marks a preflop estimate. After the flop, every possible runout is counted.</p>' : madeHand(h)}
 ${btn('dismiss', 'Back to table', 'ArrowLeft', 'green wide')}</div>`,
    'zoom',
  )
  modal.dataset.hand = String(h.number)
}
function resultPanel(h) {
  if (!h?.done) return
  const self = h.players.find((p) => p.id === u.id)
  const open = h.players.filter(
    (p) =>
      p.cards.some(Boolean) &&
      !p.fold &&
      (p.disclosure === 'required' || p.disclosure === 'shown' || (!p.disclosure && h.showdown)),
  )
  const visible = open
    .map(
      (p) =>
        `<div class="revealRow"><div><strong>${esc(p.name)}${p.disclosure === 'shown' ? ' · Shown' : ''}</strong>${p.hand?.[0]?.name ? '<small class="handRank">' + esc(p.hand[0].name) + '</small>' : ''}</div>${cards(p.cards, p.hand?.[0]?.cards)}</div>`,
    )
    .join('')
  const awards_ = awards(h)
  popup(
    'Hand #' + h.number,
    `<div class="outcome">
 ${awards_
   .map(
     (w) =>
       `<div class="row awardRow"><div><strong>${esc(w.name)}</strong><small>${esc([...w.labels].join(' + '))}</small></div><b>${'+' + fmt(w.amount)}</b></div>`,
   )
   .join('')}
 ${h.results.filter((w) => w.refund).map((w) => `<div class="row"><div><strong>${esc(w.name)}</strong><small>Uncalled chips returned</small></div><b>${fmt(w.amount)}</b></div>`).join('')}
 ${h.board.length ? '<h3>Board</h3>' + cards(h.board) : ''}
 ${h.second.length ? '<h3>Second board</h3>' + cards(h.second) : ''}
 ${visible || '<p>No hand was required to show.</p>'}
 ${self && !open.includes(self) ? '<div class="revealRow"><strong>Your cards · Private</strong>' + cards(self.cards) + '</div>' : ''}
 ${self?.disclosure === 'hidden' ? '<p>Showing shares your cards with players and live spectators. The cards also appear in table replays. Muck or do nothing to keep them private.</p><div class="buttons">' + btn('showCards:' + h.number, 'Show cards', 'Eye', 'green') + btn('muckCards:' + h.number, 'Muck', '', 'outline') + '</div>' : ''}
 ${r.watching ? '' : btn('log', 'Hand log & ledger', 'History', 'outline wide')}</div>`,
    'result',
  )
  modal.dataset.hand = String(h.number)
}
document.addEventListener('keydown', (event) => {
  if (event.target.matches?.('.board') && ['Enter', ' '].includes(event.key)) {
    event.preventDefault()
    zoomCards(r?.hand)
  }
})
async function click(action) {
  const [k, x] = action.split(':'),
    h = r?.hand
  if (k === 'publicRanks') {
    if (route()) return popup('Grand leaderboard', rankings(await api('leaderboard')), 'inviteRanks')
    window.history.pushState(null, '', entry + '#leaderboard')
    return showRanks()
  }
  if (k === 'backAuth') {
    window.history.replaceState(null, '', entry)
    return auth()
  }
  if (k === 'ranks') {
    if (modal.open && modal.dataset.key === 'inviteRanks')
      return popup('Grand leaderboard', rankings(await api('leaderboard', { page: +x })), 'inviteRanks')
    return showRanks(+x)
  }
  if (k === 'finishes') {
    finishRows = await api('finishes', { page: +x })
    finishPage = +x
    renderPage()
    return $('.finishRow')?.scrollIntoView()
  }
  if (k === 'showCards' || k === 'muckCards')
    return send('disclose', { number: +x, show: k === 'showCards' })
  if (k === 'hosts') return hostPanel()
  if (k === 'role') return rolePanel(x)
  if (k === 'pause') return send('pause', { paused: !r.paused })
  if (k === 'cohost' || k === 'uncohost' || (k === 'transfer' && r?.event)) {
    const p = r.hosting.people.find((p) => p.id === x)
    if (!p) return toast('Player unavailable.')
    if (k === 'transfer' && !confirm('Transfer host to ' + p.name + '? You will give up host controls.'))
      return
    if (k === 'uncohost' && !confirm('Remove ' + p.name + ' as co-host?')) return
    await send(k, { id: x })
    if (k !== 'transfer') hostPanel()
    return
  }
  if (k === 'tables' && r.watching)
    return popup(
      'Watch a table',
      '<div class="buttons">' +
        Array.from({ length: r.event.tables }, (_, i) =>
          btn(
            'desk:' + (i + 1),
            'Table ' + (i + 1),
            'Table2',
            i + 1 === r.event.table ? 'green' : 'outline',
          ),
        ).join('') +
        '</div>',
    )
  if (k === 'standings')
    return popup(r.champion ? 'Final results' : 'Standings', standings(), 'standings')
  if (k === 'privacy') return privacy()
  if (k === 'erase')
    return simple(
      'deleteProfile',
      'Delete account',
      '<p>This permanently removes your login, private profile, notes, inbox and personal history. Past games and reports may retain your username. This cannot be undone.</p>' +
        input('name', '', u.name, 'autocomplete="username"', 'hidden') +
        input(
          'password',
          'Confirm password',
          '',
          'required autocomplete="current-password"',
          'password',
        ),
      'Permanently delete my account',
    )
  if (k === 'sessions') {
    await send('sessions')
    return toast('Other sessions signed out')
  }
  if (k === 'ban' || k === 'resolve' || k === 'reinstate') {
    if (confirm('Confirm moderation action?')) return send('moderate', { id: x, action: k })
    return
  }
  if (k === 'recovery')
    return simple(
      'newKey',
      'Replace recovery key',
      input('name', '', u.name, 'autocomplete="username"', 'hidden') +
        input(
          'password',
          'Confirm your password',
          '',
          'required autocomplete="current-password"',
          'password',
        ),
      'Generate key',
    )
  if (k === 'reset')
    return simple(
      'reset',
      'Recover account',
      input('name', 'Username', '', 'required') +
        input('key', 'Recovery key', '', 'required', 'password') +
        input('password', 'New password', '', 'required minlength="8" maxlength="128"', 'password'),
      'Reset password',
    )
  if (k === 'dismiss') return modal.close()
  if (k === 'go') return go(x)
  if (k === 'login' || k === 'register') {
    showAuth = k === 'register'
    return auth()
  }
  if (k === 'new' || k === 'tourney') {
    clubKey = x || ''
    // Start every create screen from the preset, never a previous form's levels.
    levels = null
    create(k === 'tourney')
    scrollTo(0, 0)
    return
  }
  if (k === 'levelAdd') {
    syncLevels()
    const last = levels.at(-1) || { sb: 5, bb: 10 }
    levels.push({ sb: last.sb * 2, bb: last.bb * 2, ante: 0, minutes: last.minutes || 10, hands: 0 })
    levels.at(-2).hands = 0
    if (!levels.at(-2).minutes) levels.at(-2).minutes = 10
    return paintLevels()
  }
  if (k === 'levelCopy') {
    syncLevels()
    const i = +x
    levels.splice(i + 1, 0, { ...levels[i] })
    return paintLevels()
  }
  if (k === 'levelDel') {
    syncLevels()
    if (levels.length > 1) levels.splice(+x, 1)
    return paintLevels()
  }
  if (k === 'levelUp' || k === 'levelDown') {
    syncLevels()
    const i = +x,
      j = k === 'levelUp' ? i - 1 : i + 1
    if (j < 0 || j >= levels.length) return
    ;[levels[i], levels[j]] = [levels[j], levels[i]]
    return paintLevels()
  }
  if (k === 'levelPreset') {
    const [sb, bb] = [$('#create [name=sb]')?.value || 5, $('#create [name=bb]')?.value || 10]
    levels = PRESETS[x](+sb, +bb)
    return paintLevels()
  }
  if (k === 'quick') return quickSeat()
  if (k === 'practice') {
    let room = await api('create', {
      name: 'Practice lounge',
      size: 6,
      sb: 5,
      bb: 10,
      game: 'nlh',
      stack: 1000,
      clock: 45,
      bank: 30,
      level: 10,
      min: 0,
      max: 0,
      ante: 0,
      bomb: 0,
      auto: true,
      rabbit: true,
    })
    for (let i = 0; i < 3; i++)
      await api('bot', { code: room.code, level: BOT_TIERS[i] })
    await api('deal', { code: room.code })
    return openRoom(room.code)
  }
  if (k === 'room') return openRoom(x)
  if (k === 'size') {
    $('#size').value = Math.max(
      $('#create').elements.tourney.value === 'yes' ? 3 : 2,
      Math.min(10, +$('#size').value + Number(x)),
    )
    return preview()
  }
  if (k === 'gary') {
    pic = null
    $('.photo img').src = mount + '/art/gary.gif'
    $('#file').value = ''
    return
  }
  if (k === 'sound') {
    sound = !sound
    localStorage.sound = sound ? 'on' : 'off'
    $('header').outerHTML = header()
    if ($('[name=sound]')) $('[name=sound]').checked = sound
    return ping()
  }
  if (k === 'full')
    return document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen()
  if (k === 'joinCode')
    return simple(
      'joinCode',
      'Join Table',
      input('code', 'Invitation link or room code', '', 'required placeholder="Paste a link or code"'),
      'Open table',
    )
  if (k === 'filter') {
    if (x) {
      filter = x
      modal.close()
      return lobby()
    }
    return popup(
      'Table filters',
      `<div class="more">${['all', 'open', 'nlh', 'plo', 'hilo'].map((f, i) => btn('filter:' + f, ['All tables', 'Open seats', 'Hold’em', 'Omaha', 'Omaha Hi/Lo'][i], filter === f ? 'Check' : '', 'flat')).join('')}</div>`,
    )
  }
  if (k === 'alerts')
    return popup(
      'Notifications',
      u.alerts
        .map(
          (a) =>
            `<div class="row">${esc(a.message)}${a.code ? btn('room:' + a.code, 'Open', '', 'outline') : ''}</div>`,
        )
        .join('') +
        (u.alerts.length
          ? btn('clear', 'Clear notifications', '', 'outline')
          : empty('You’re all caught up.')),
    )
  if (k === 'addFriend')
    return simple(
      'friend',
      'Add friend',
      input('name', 'Username', '', 'required maxlength="18"'),
      'Send request',
    )
  if (k === 'accept') return send('friend', { name: x })
  if (k === 'dm') return msgs(x)
  if (k === 'club')
    return simple(
      'club',
      'New club',
      input('name', 'Club name', '', 'required maxlength="32"'),
      'Create club',
    )
  if (k === 'joinClub')
    return simple('joinClub', 'Join club', input('key', 'Club code', '', 'required'), 'Join')
  if (k === 'announce')
    return simple(
      'announce',
      'Club update',
      input('msg', 'Announcement', '', 'required maxlength="300"') + input('key', '', x, '', 'hidden'),
      'Post',
    )
  if (k === 'player') {
    if (x === u.id) return r ? manage() : go('Profile')
    const p = r?.seats.find((s) => s.id === x) || u.friends.find((s) => s.id === x)
    return popup(
      esc(p.name),
      `<div class="friend">${avatar(p)}${esc(p.name)}</div>
  <form id="note">${input('id', '', x, '', 'hidden')}${input('msg', 'Private note', u.notes[x] || '', 'maxlength="300"')}${submit('Save note')}</form>
  <div class="buttons">${u.friends.some((f) => f.id === x) ? btn('dm:' + x, 'Message', '', 'outline') : btn('accept:' + p.name, 'Add friend', '', 'outline')}${btn('block:' + x, 'Block', '', 'outline')}${btn('report:' + x, 'Report', '', 'danger')}</div>`,
    )
  }
  if (k === 'report')
    return simple(
      'report',
      'Report player',
      input('id', '', x, '', 'hidden') + input('msg', 'What happened?', '', 'required maxlength="300"'),
      'Send report',
    )
  if (k === 'watch') {
    const a = historyRows[Number(x)]
    replay = await api('replay', { code: a.code, number: a.number })
    index = 0
    return replayFrame()
  }
  if (k === 'step') {
    index = Math.max(0, Math.min(index + Number(x), replay.events.length - 1))
    return replayFrame()
  }
  if (k === 'invite' && !x)
    return popup(
      'Invite friends',
      `<small>Room code</small><h2>${r.invite}</h2><input readonly value="${location.origin}/games/ddpoker/${r.invite}">${btn('copy', 'Copy invite link', 'Copy', 'green wide')}
 ${u.friends.map((p) => `<div class="row">${esc(p.name)}${btn('invite:' + p.id, 'Invite', '', 'outline')}</div>`).join('')}`,
    )
  if (k === 'copy') {
    const el = $('dialog input')
    el.select()
    try {
      await navigator.clipboard.writeText(el.value)
    } catch {
      if (!document.execCommand('copy')) return toast('Select and copy the invitation above.')
    }
    return toast('Invite copied')
  }
  if (k === 'call') {
    if (connected()) {
      $('#callbar').classList.remove('collapsed')
      return
    }
    return popup(
      'Table call',
      `<p>Invite seated friends to join here. Your microphone or camera turns on only when you choose a mode. Direct calls can reveal your network address to other participants. Use only with people you trust.</p><div class="buttons">${btn('media:voice', 'Voice', 'Mic', 'outline')}${btn('media:video', 'Voice & video', 'Video', 'green')}</div>`,
    )
  }
  if (k === 'media') {
    modal.close()
    return joinCall({ api, code: r.code, user: u.id, video: x === 'video', button: btn, toast })
  }
  if (k === 'audio' || k === 'video') return toggleMedia(k)
  if (k === 'collapse') return $('#callbar').classList.toggle('collapsed')
  if (k === 'hang') return stop()
  if (k === 'manage') return manage()
  if (k === 'spectate') return spectate(x)
  if (k === 'desk') return spectate(r.code, +x)
  if (k === 'vote') return send('vote', { number: h.number, yes: x === 'yes' })
  if (k === 'select') {
    if (r.seats.some((s) => s.id === u.id)) return toast('You already have a seat.')
    return popup('Take a seat', joinForm(Number(x)))
  }
  if (k === 'bot') {
    const free = r.seats.length < (r.cfg.field || r.cfg.size)
    if (!free) return toast('The table is full.')
    const pick = (level, label, detail) =>
      `<button type="button" class="botPick" data-do="botPick:${level}"><strong>${label}</strong><small>${detail}</small></button>`
    return popup(
      'Add a practice bot',
      `<p>Choose how the bot plays. Every tier sees only its own cards and the public table.</p>
 <div class="botPicks">${pick('easy', 'Easy', 'Loose and passive. Calls too much, rarely bluffs.')}${pick('medium', 'Medium', 'Balanced ranges, position aware, some bluffs.')}${pick('hard', 'Hard', 'Tight-aggressive, pot-odds aware, plays draws and bluffs.')}</div>`,
      'bot',
    )
  }
  if (k === 'botPick') {
    modal.close()
    await send('bot', { level: x })
    return toast(botLabel(x) + ' bot seated')
  }
  if (k === 'botLevel') {
    const [id, level] = String(x).split('|')
    const p = r.seats.find((s) => s.id === id)
    if (!p || !BOT_TIERS.includes(level)) return toast('Difficulty unavailable.')
    await send('botLevel', { id, level })
    return editSeatPanel(id)
  }
  if (k === 'editSeat') return editSeatPanel(x)
  if (k === 'configure') {
    levels = r.cfg.schedule ? r.cfg.schedule.map((l) => ({ ...l })) : null
    return simple(
      'configure',
      'Table rules',
      num('sb', 'Small blind', r.cfg.sb, 1) +
        num('bb', 'Big blind', r.cfg.bb, 2) +
        num('clock', 'Turn seconds', r.cfg.clock) +
        num('hold', 'Showdown hold seconds · 0 auto', r.cfg.hold || 0, 0, 120) +
        toggle('auto', 'Automatic next hand', r.cfg.auto) +
        toggle('approval', 'Host approval', r.cfg.approval) +
        toggle('reveal', 'Show all showdown hands', r.cfg.reveal) +
        blindEditor(),
      'Save rules',
    )
  }
  if (k === 'chat') {
    chatOpen = !chatOpen
    return table()
  }
  if (k === 'handlog') {
    popup('Hand log', handLog(r.hand, r.hand?.recap), 'handlog')
    return
  }
  if (k === 'blinds') {
    const c = r.cfg,
      b = r.blinds,
      list = c.schedule || []
    popup(
      'Blind schedule',
      list.length
        ? `<table class="blindTable"><tr><th>#</th><th>SB</th><th>BB</th><th>Ante</th><th>Ends</th></tr>${list
            .map(
              (l, i) =>
                `<tr class="${b && i === b.level ? 'now' : ''}"><td>${i + 1}</td><td>${fmt(l.sb)}</td><td>${fmt(l.bb)}</td><td>${l.ante ? fmt(l.ante) : '–'}</td><td>${l.minutes ? l.minutes + ' min' : ''}${l.minutes && l.hands ? ' or ' : ''}${l.hands ? l.hands + ' hands' : ''}${!l.minutes && !l.hands ? 'Final' : ''}</td></tr>`,
            )
            .join('')}</table>${b ? '<p>Now · level ' + (b.level + 1) + ' with ' + fmt(b.sb) + '/' + fmt(b.bb) + ' blinds.</p>' : ''}`
        : `<p>${c.tourney ? 'Blinds double every ' + c.level + ' minutes.' : 'Fixed blinds for this ring game.'}</p>`,
      'blinds',
    )
    return
  }
  if (k === 'log') return ledger()
  if (k === 'csv') {
    const csv = Array.from(modal.querySelectorAll('tr'), (tr) =>
      Array.from(tr.children, (x) => x.textContent).join(','),
    ).join('\n')
    const a = document.createElement('a')
    a.download = 'DDPoker-' + r.code + '.csv'
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    return
  }
  if (k === 'action') {
    if (
      x === 'call' &&
      h.limits.call > 0 &&
      h.limits.call === h.players[h.actor].stack &&
      !confirm('Call all in for ' + fmt(h.limits.call) + '?')
    )
      return
    if (x === 'all' && !confirm('Go all in for ' + fmt(h.limits.max) + '?')) return
    return send('act', {
      turn: h.turn,
      number: h.number,
      type: x === 'all' ? 'raise' : x,
      amount: h.limits.max,
    })
  }
  if (k === 'raise') {
    const l = h.limits
    simple(
      'raise',
      h.bet ? 'Raise to' : 'Bet',
      num('amount', 'Total chips · ' + l.min + ' to ' + l.max, l.min, l.min, l.max) +
        `<input aria-label="Bet amount" type="range" id="slider" value="${l.min}" min="${l.min}" max="${l.max}"><div class="buttons">${[0.33, 0.5, 0.75, 1].map((n, i) => btn('preset:' + n, ['⅓ pot', '½ pot', '¾ pot', 'Pot'][i], '', 'outline')).join('')}</div>`,
      'Confirm',
    )
    modal.dataset.turn = lastTurn
    return
  }
  if (k === 'preset') {
    const l = h.limits
    $('#slider').value = $('#raise input').value = Math.min(
      l.max,
      Math.max(l.min, Math.round(h.bet + (h.pot + l.call) * Number(x))),
    )
    return
  }
  if (k === 'rabbit')
    return popup(
      'Undealt cards',
      cards((await api('rabbit', { code: r.code })).rabbit) + '<p>The result stays the same.</p>',
    )
  if (k === 'result') return resultPanel(h)
  if (k === 'exposed') return zoomCards(h, x)
  if (k === 'zoom') return zoomCards(h)
  if (
    ['kick', 'transfer', 'close', 'block'].includes(k) &&
    !confirm(
      {
        kick: 'Remove this player?',
        transfer: 'Pass host control?',
        close: 'Close this table for everyone?',
        block: 'Block this player?',
      }[k],
    )
  )
    return
  await send(k, { id: x })
  if (k === 'invite') toast('Invitation sent')
}
async function guard(fn) {
  if (busy) return
  rev++
  busy = true
  try {
    await fn()
  } catch (e) {
    toast(e.message)
    if (e.message === 'Sign in again.') await go('Lobby')
  } finally {
    busy = false
    flush()
  }
}
document.addEventListener('click', (e) => {
  if (!ac && window.AudioContext) ac = new AudioContext()
  const b = e.target.closest('[data-do]')
  if (b) guard(() => click(b.dataset.do))
  if (e.target === modal && e.clientX < modal.getBoundingClientRect().left) modal.close()
})
document.addEventListener('submit', (e) => {
  e.preventDefault()
  const form = e.target,
    k = form.id
  guard(async () => {
    const a = Object.fromEntries(new FormData(form))
    if (k === 'deleteProfile') {
      await api(k, a)
      clearPrivate()
      changes?.postMessage('changed')
      window.history.replaceState(null, '', entry)
      return auth()
    }
    if (k === 'newKey') {
      const { key } = await api('recovery', a)
      return popup(
        'Recovery key',
        '<p>Store this in your password manager. It is shown once and grants account access.</p><code>' +
          esc(key) +
          '</code>',
      )
    }
    if (k === 'reset') {
      await api('reset', a)
      changes?.postMessage('changed')
      modal.close()
      auth()
      toast('Password reset. Sign in again.')
      return
    }
    if (k === 'auth') {
      home(await api(showAuth ? 'register' : 'login', { ...a, pic }))
      changes?.postMessage('changed')
      return refresh()
    }
    if (k === 'profile') {
      await send(k, { ...config(form), pic })
      toast('Profile saved')
      return
    }
    if (k === 'create') {
      const d = await api('create', config(form))
      return openRoom(d.code)
    }
    if (k === 'joinCode') {
      const key = a.code.trim().toUpperCase().replace(/\/$/, '').split('/').pop()
      if (!/^(?:[A-Z0-9]{5}|[A-F0-9]{12})$/.test(key))
        throw Error('Enter a five-character room code or invitation link.')
      return openRoom(key)
    }
    if (k === 'raise')
      return send('act', { type: 'raise', turn: r.hand.turn, number: r.hand.number, amount: +a.amount })
    if (k === 'join') return send('join', { ...a, pos: +a.pos, stack: +a.stack })
    if (k === 'dm') {
      home(await api('dm', a))
      form.reset()
      fillDm(a.id)
      return
    }
    if (k === 'configure') return send(k, config(form))
    await send(k, a)
    if (k === 'friend') toast('Request sent')
    if (k === 'report') toast('Report saved for the operator')
  })
})
document.addEventListener('input', (e) => {
  if (e.target.closest('#create')) preview()
  if (e.target.closest('#levels')) syncLevels()
  if (e.target.id === 'slider') $('#raise input').value = e.target.value
  else if (e.target.closest('#raise')) $('#slider').value = e.target.value
})
document.addEventListener('change', (e) => {
  const el = e.target
  if (el.name === 'sound') {
    sound = el.checked
    localStorage.sound = sound ? 'on' : 'off'
    $('header').outerHTML = header()
  }
  if (el.name === 'motion') {
    localStorage.motion = el.checked ? 'on' : 'off'
    document.body.classList.toggle('reduce', !el.checked)
  }
  if (el.id === 'file' && el.files[0])
    guard(async () => {
      const file = el.files[0]
      if (file.size > 5000000) throw Error('Choose an image under 5 MB.')
      const image = await createImageBitmap(file)
      const c = document.createElement('canvas'),
        s = Math.min(image.width, image.height)
      c.width = c.height = 256
      c.getContext('2d').drawImage(
        image,
        (image.width - s) / 2,
        (image.height - s) / 2,
        s,
        s,
        0,
        0,
        256,
        256,
      )
      image.close()
      const data = c.toDataURL('image/jpeg', 0.9)
      $('.photo img').src = data
      pic = data.split(',')[1]
    })
})
let polling = false,
  queued = false
function flush() {
  if (queued && !polling && !busy) {
    queued = false
    queueMicrotask(sync)
  }
}
async function sync() {
  if (!u || document.hidden) return
  if (busy || polling) {
    queued = true
    return
  }
  const ver = rev
  polling = true
  try {
    const d = r?.watching
      ? await api('watch', { key: r.code, table: r.event?.table || 1 })
      : await api(r ? 'room' : 'home', r ? { code: r.code } : {})
    if (busy || ver !== rev) {
      queued = true
      return
    }
    if (r) {
      if (JSON.stringify(d) !== JSON.stringify(r)) {
        r = d
        table()
      }
    } else if (page === 'Leaderboard' && d.me && u.id === d.me.id) {
      home(d)
      const next = await api('leaderboard', { page: ladder?.page || 0 })
      if (ver === rev && page === 'Leaderboard' && JSON.stringify(next) !== JSON.stringify(ladder)) {
        ladder = next
        renderPage()
      }
    } else if (JSON.stringify(d) !== JSON.stringify(H)) {
      home(d)
      if (!u) {
        modal.close()
        return auth()
      }
      if (['Lobby', 'Friends', 'My Tables', 'Clubs', 'Tournaments'].includes(page)) renderPage()
      if (modal.open && modal.dataset.key === 'dm') fillDm($('#dm input').value)
    }
  } catch (e) {
    if (ver !== rev) return
    if (e.message.includes('unavailable') || e.message.includes('Sign in again')) {
      toast(e.message)
      go('Lobby')
    } else toast('Reconnecting…')
  } finally {
    polling = false
    flush()
  }
}
setInterval(() => {
  if (stream?.readyState !== 1) sync()
}, 2400)
setInterval(sync, 12500)
document.addEventListener('visibilitychange', sync)
refresh().catch((e) => toast(e.message))
