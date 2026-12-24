import { connect } from 'node:http2'
import { createPrivateKey,sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { content,requireThat,shape } from './input.mjs'
import { revision } from './inbox.mjs'

// APNs credentials are deployment inputs, independent of LittleCase device grants.
export function appleTransport(env) {
  if(!env.LC_APNS_KEY)return null
  const {LC_APNS_TEAM:team,LC_APNS_KEY_ID:keyId,LC_APNS_TOPIC:topic,LC_APNS_ENV:mode}=env
  requireThat(/^[A-Z0-9]{10}$/.test(team) && /^[A-Z0-9]{10}$/.test(keyId) &&
    typeof topic==='string' && /^[a-zA-Z0-9.-]{3,200}$/.test(topic) && ['development','production'].includes(mode))
  const endpoint=mode==='development'?'https://api.sandbox.push.apple.com':'https://api.push.apple.com'
  const key=createPrivateKey(readFileSync(env.LC_APNS_KEY))
  requireThat(key.asymmetricKeyType==='ec' && key.asymmetricKeyDetails.namedCurve==='prime256v1')
  let socket,auth,issued=0
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url')

  // Use Node's standard ES256 signer. Reuse the provider token for at most 45 minutes.
  function bearer() {
    const now=Math.floor(Date.now()/1000)
    if(!auth || now-issued>2700) {
      const input=encode({alg:'ES256',kid:keyId})+'.'+encode({iss:team,iat:now})
      const signature=sign('sha256',Buffer.from(input),{key,dsaEncoding:'ieee-p1363'})
      auth='bearer '+input+'.'+signature.toString('base64url')
      issued=now
    }
    return auth
  }

  // Consume provider responses locally. Do not log the token, item, or provider response body.
  async function deliver(token,payload) {
    if(!socket || socket.closed || socket.destroyed){
      socket=connect(endpoint)
      socket.on('error',()=>{})
      socket.unref()
    }
    return new Promise((resolve,reject)=>{
      const stream=socket.request({
        ':method':'POST',':path':'/3/device/'+token,
        'authorization':bearer(),'apns-topic':topic,'apns-push-type':'alert','apns-expiration':'0'
      })
      stream.setTimeout(15000,()=>stream.destroy(new Error('timeout')))
      stream.on('error',reject)
      stream.on('response',headers=>resolve(headers[':status']))
      stream.resume()
      stream.end(JSON.stringify(payload))
    })
  }
  return {deliver,close:()=>socket?.destroy()}
}

// Register only the current device, and remove an old address when the owner disables alerts.
export function configurePush(db,actor,body,available) {
  const {enabled,token}=shape(body,['enabled','token'])
  requireThat(typeof enabled==='boolean')
  if(enabled) {
    requireThat(available,'服务尚未配置 Apple 推送',503)
    requireThat(/^(?:[a-f0-9]{2}){16,256}$/.test(content(token,512)))
    // Refreshing the same APNs address on foreground entry must not skip a pending alert.
    const prior = db.prepare('SELECT since FROM notifications WHERE device=? AND token=?').get(actor.id,token)
    db.prepare('INSERT OR REPLACE INTO notifications(device,token,since) VALUES (?,?,?)')
      .run(actor.id,token,prior?.since ?? revision(db))
  } else db.prepare('DELETE FROM notifications WHERE device=?').run(actor.id)
  return {enabled}
}

// Send only generic alerts for published items. Delivery failure never changes the stored inbox.
export function dispatcher(db,transport) {
  let cursor=revision(db)
  let closed=false
  async function notify(row) {
    const targets=db.prepare(`
      SELECT n.device,n.token FROM notifications n JOIN devices d ON d.id=n.device
      WHERE d.revoked IS NULL AND n.since<? AND EXISTS (
        SELECT 1 FROM credentials c WHERE c.device=n.device AND c.kind='owner' AND c.until>?
      )`).all(row.seq,Date.now())
    for(const target of targets){
      if(closed)return
      try {
        const payload={aps:{alert:{title:'LittleCase',body:'收件箱有新内容'}},item:row.item}
        const status=await transport.deliver(target.token,payload)
        if(!closed && status===410)db.prepare('DELETE FROM notifications WHERE device=? AND token=?')
          .run(target.device,target.token)
        if(status!==200)console.warn('推送未送达',status)
      } catch { console.warn('推送暂不可用') }
    }
  }
  function poll() {
    if(!transport || closed)return
    const latest=revision(db)
    for(const row of db.prepare("SELECT item,seq FROM changes WHERE seq>? AND action='create' ORDER BY seq").all(cursor)) {
      void notify(row)
    }
    cursor=latest
  }
  return {poll,close(){closed=true;transport?.close()}}
}
