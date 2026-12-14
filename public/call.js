// Peer media never enters the game state. There is no automatic camera or microphone access.
let current = null
const $ = (s) => document.querySelector(s)
export function connected() {
  return !!current
}
function tile(id, label, media, self = false) {
  const item = document.createElement('div')
  item.id = 'p' + id
  const video = document.createElement('video')
  video.playsInline = true
  video.autoplay = true
  video.muted = self
  video.srcObject = media
  const name = document.createElement('span')
  name.textContent = label
  item.append(video, name)
  $('#peers').append(item)
  video.play().catch(() => {
    item.onclick = () => video.play()
  })
}
export function stop() {
  const c = current
  if (!c) return
  current = null
  clearInterval(c.timer)
  c.stream.getTracks().forEach((t) => t.stop())
  for (const p of c.peers.values()) p.pc.close()
  $('#callbar')?.remove()
  c.api('callEnd', { code: c.code }).catch(() => {})
}
export function toggleMedia(kind) {
  const t = current?.stream.getTracks().find((t) => t.kind === kind)
  if (t) {
    t.enabled = !t.enabled
    $('#callbar [data-do="' + kind + '"]').classList.toggle('muted', !t.enabled)
  }
}
export async function joinCall({ api, code, user, video, button, toast }) {
  if (current) return
  if (!navigator.mediaDevices || !window.RTCPeerConnection)
    throw Error('Calls need a supported browser on localhost or HTTPS.')
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: video ? { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15 } } : false,
  })
  const c = (current = { code, api, stream, peers: new Map() })
  const post = (op, data = {}) => api(op, { ...data, code })
  try {
    await post('callStart')
    const bar = document.createElement('section')
    bar.id = 'callbar'
    bar.innerHTML = `<div id="peers"></div><div class="buttons">${button('audio', '', 'Mic', 'flat', 'Mute or unmute')}${video ? button('video', '', 'Video', 'flat', 'Camera on or off') : ''}${button('hang', '', 'PhoneOff', 'danger', 'Leave call')}${button('collapse', '', 'Minus', 'flat', 'Toggle call panel')}</div>`
    document.body.append(bar)
    tile(user, 'You', stream, true)
    async function connect(member) {
      const { id, instance, name } = member
      const pc = new RTCPeerConnection({ iceServers: [] })
      const send = (packet) => post('signal', { to: id, packet }).catch(() => {})
      const peer = { pc, instance, send, pending: [] }
      c.peers.set(id, peer)
      const incoming = new MediaStream()
      tile(id, name, incoming)
      pc.ontrack = (e) => {
        incoming.addTrack(e.track)
        const el = $('#p' + id + ' video')
        if (el) {
          el.srcObject = incoming
          el.play().catch(() => {})
        }
      }
      pc.onicecandidate = (e) => {
        if (e.candidate) send({ ice: e.candidate.toJSON() })
      }
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') toast('Could not connect directly to ' + name)
      }
      for (const kind of ['audio', 'video']) {
        const t = stream.getTracks().find((t) => t.kind === kind)
        if (t) pc.addTrack(t, stream)
        else if (user < id) pc.addTransceiver(kind, { direction: 'recvonly' })
      }
      if (user < id) {
        await pc.setLocalDescription(await pc.createOffer())
        await send({ sdp: pc.localDescription.toJSON() })
      }
    }
    async function poll() {
      if (current !== c || c.busy) return
      c.busy = true
      try {
        const { members, signals } = await post('callPoll')
        if (current !== c) return
        for (const [id, peer] of c.peers)
          if (!members.some((m) => m.id === id && m.instance === peer.instance)) {
            peer.pc.close()
            c.peers.delete(id)
            $('#p' + id)?.remove()
          }
        for (const m of members) if (!c.peers.has(m.id)) await connect(m)
        for (const { from, instance, packet } of signals) {
          const p = c.peers.get(from)
          if (!p || p.instance !== instance) continue
          const { pc } = p
          if (packet.sdp) {
            await pc.setRemoteDescription(packet.sdp)
            if (packet.sdp.type === 'offer') {
              await pc.setLocalDescription(await pc.createAnswer())
              await p.send({ sdp: pc.localDescription.toJSON() })
            }
            for (const ice of p.pending.splice(0)) await pc.addIceCandidate(ice)
          } else if (packet.ice) {
            if (pc.remoteDescription) await pc.addIceCandidate(packet.ice)
            else p.pending.push(packet.ice)
          }
        }
      } catch (e) {
        if (current === c) {
          stop()
          toast('Call ended. ' + e.message)
        }
      } finally {
        c.busy = false
      }
    }
    c.timer = setInterval(poll, 1100)
    poll()
  } catch (e) {
    stop()
    throw e
  }
}
window.addEventListener('pagehide', stop)
