import {check} from './engine.js'

export const headers={
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Permissions-Policy':'geolocation=(), payment=(), microphone=(self), camera=(self)',
  'Cross-Origin-Resource-Policy':'same-origin',
  'Cross-Origin-Opener-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'self'; connect-src 'self' wss://ddpoker.drohadto-hosting.workers.dev; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  'Cache-Control':'no-store'
}
export function allow(map,ip,category){
  const now=Date.now()
  const key=category+ip
  if(map.size>5000)for(const [k,x] of map)if(x.until<=now)map.delete(k)
  const item=map.get(key)
  const count=!item||item.until<=now?{until:now+60000,n:0}:item
  map.set(key,count)
  check(++count.n<=({auth:30,join:60,request:1800})[category],'Try again in one minute.')
}
// Accept a browser canvas JPEG. Reject EXIF, comments and metadata segments.
export function validJpeg(b){
  if(b.length<30||b.length>180000||b.readUInt16BE(0)!==0xffd8||b.readUInt16BE(b.length-2)!==0xffd9)return false
  let frame=false
  for(let i=2;i+4<b.length;){
    if(b[i++]!==255)return false
    const m=b[i++],len=b.readUInt16BE(i)
    if(len<2||i+len>b.length)return false
    if(m===0xc0){
      if(len<8||b.readUInt16BE(i+3)!==256||b.readUInt16BE(i+5)!==256)return false
      frame=true
    }else if(m===0xda){
      for(let j=i+len;j<b.length-2;j++)if(b[j]===255&&b[j+1]!==0&&!(b[j+1]>=208&&b[j+1]<=215))return false
      return frame
    }else if(m===0xe0){if(len!==16||b.toString('ascii',i+2,i+6)!=='JFIF')return false}
    else if(![0xc4,0xdb,0xdd].includes(m))return false
    i+=len
  }
  return false
}
