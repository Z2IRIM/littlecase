import { randomBytes, randomUUID } from 'node:crypto'
import { atomic, audit, changed } from './data.mjs'
import { digest, label, requireThat, secret, shape } from './input.mjs'

const lease = 90 * 86400000
const cookie = '__Host-littlecase'
const renewWindow = 30 * 86400000

// Use a short-lived single-use grant. The raw code is returned only to its issuer.
export function invite(db, issuer = null, actor='服务终端') {
  const code = randomBytes(16).toString('hex')
  const until = Date.now() + 5 * 60000
  return atomic(db,()=>{
    if (issuer) {
      const device=db.prepare(`SELECT name FROM devices WHERE id=? AND revoked IS NULL
        AND EXISTS(SELECT 1 FROM credentials WHERE device=? AND kind!='tool' AND until>?)`).get(issuer,issuer,Date.now())
      requireThat(device,'设备连接已失效',401)
      actor=device.name
    }
    db.prepare('DELETE FROM invitations WHERE until <= ?').run(Date.now())
    db.prepare('INSERT INTO invitations VALUES (?,?,?)').run(digest(code), issuer, until)
    audit(db,'access','生成一次性配对码','5 分钟内有效，只能使用一次。',actor)
    return { code, until, id:invitationId(digest(code)) }
  })
}

// A management reference cannot be redeemed as a pairing code.
export function invitationId(fingerprint) {
  return digest('invitation:'+fingerprint)
}

// A device may cancel only its own unused invitation, never one from another issuer.
export function cancelInvitation(db,actor,id) {
  requireThat(/^[a-f0-9]{64}$/.test(id))
  return atomic(db,()=>{
    const row=db.prepare('SELECT digest FROM invitations WHERE issuer=? AND until>?').all(actor.id,Date.now())
      .find(c=>invitationId(c.digest)===id)
    requireThat(row,'配对码已使用或已失效',404)
    db.prepare('DELETE FROM invitations WHERE issuer=? AND digest=?').run(actor.id,row.digest)
    audit(db,'access','作废配对码','已作废本机生成的配对码。',actor.name)
    changed(db,'devices')
    return {cancelled:true}
  })
}

// Avoid persistent browser credentials accessible from page scripts.
function setCookie(res, value) {
  res.setHeader('Set-Cookie', cookie + '=' + value + '; Path=/; Max-Age=' + lease / 1000 + '; Secure; HttpOnly; SameSite=Strict')
}

// Exchange an invitation once, creating separate owner and limited tool credentials.
export function pair(db, res, body) {
  const { name, kind, code } = shape(body,['name','kind','code'])
  requireThat(['web','native','mobile'].includes(kind))
  const device = { id: randomUUID(), name: label(name,60), created: Date.now() }
  requireThat(typeof code === 'string' && /^[0-9a-f]{32}$/i.test(code), '配对码无效或已过期',403)
  const credentials = atomic(db, () => {
    const result = db.prepare('DELETE FROM invitations WHERE digest=? AND until>? RETURNING issuer').get(digest(code.toLowerCase()),Date.now())
    requireThat(result,'配对码无效或已过期',403)
    db.prepare('INSERT INTO devices VALUES (?,?,?,NULL)').run(device.id,device.name,device.created)
    const values = {}
    for (const role of (kind === 'native' ? ['owner','tool'] : [kind === 'web' ? 'web' : 'owner'])) {
      const raw = secret()
      db.prepare('INSERT INTO credentials VALUES (?,?,?,?)').run(digest(raw),device.id,role,Date.now()+lease)
      values[role] = raw
    }
    changed(db,'devices')
    const source=result.issuer ? db.prepare('SELECT name FROM devices WHERE id=?').get(result.issuer).name : '服务管理端'
    audit(db,'access','设备配对成功',device.name+' 已获授权。',source)
    return values
  })
  if (kind === 'web') {
    setCookie(res,credentials.web)
    return { device }
  }
  return { device, credentials }
}

// Check persisted revocation again after any asynchronous upload or long wait.
export function valid(db, identity) {
  return db.prepare('SELECT 1 FROM credentials c JOIN devices d ON d.id=c.device WHERE c.digest=? AND d.revoked IS NULL AND c.until>?')
    .get(identity.fingerprint,Date.now()) !== undefined
}

// Resolve roles exclusively from server records. Browser and bearer channels never mix.
export function authenticate(db, req, res) {
  const auth = req.headers.authorization
  const browser = req.headers.cookie?.split(/;\s*/).find(p=>p.startsWith(cookie+'='))?.slice(cookie.length+1)
  const value = auth ? /^Bearer ([\w-]{43})$/.exec(auth)?.[1] : browser
  requireThat(value && !(auth && browser),'请重新连接设备',401)
  const fingerprint = digest(value)
  const device = db.prepare(
    'SELECT d.id,d.name,c.kind,c.until FROM devices d JOIN credentials c ON c.device=d.id WHERE c.digest=? AND d.revoked IS NULL AND c.until>?'
  ).get(fingerprint,Date.now())
  requireThat(device && (device.kind === 'web') === !auth,'设备连接已失效',401)
  if (device.until - Date.now() < renewWindow) {
    const result = db.prepare('UPDATE credentials SET until=? WHERE digest=? AND until>?').run(Date.now()+lease,fingerprint,Date.now())
    requireThat(result.changes,'设备连接已失效',401)
    if (device.kind === 'web') setCookie(res,value)
  }
  return { id:device.id, name:device.name, tool: device.kind==='tool', fingerprint }
}

// Entries from expired devices remain attributed to the original display name.
export function devices(db) {
  return db.prepare('SELECT d.id,d.name,d.created FROM devices d WHERE revoked IS NULL AND EXISTS (SELECT 1 FROM credentials c WHERE c.device=d.id AND until>?) ORDER BY created')
    .all(Date.now())
}

// Propagate revocation to every client sharing this device and its unused invitations.
export function revoke(db, id, actor='管理页') {
  atomic(db, () => {
    const result = db.prepare('UPDATE devices SET revoked=? WHERE id=? AND revoked IS NULL RETURNING name').get(Date.now(),id)
    requireThat(result,'该设备已断开',404)
    db.prepare('DELETE FROM invitations WHERE issuer=?').run(id)
    db.prepare('DELETE FROM notifications WHERE device=?').run(id)
    db.prepare('DELETE FROM credentials WHERE device=?').run(id)
    audit(db,'access','撤销设备授权',result.name+' 的所有授权及待用配对码已失效。',actor)
    changed(db,'devices')
  })
}

// Once restored, a backup cannot bring old sessions or outstanding invites back to life.
export function clearConnections(db,actor) {
  atomic(db, () => {
    db.exec('DELETE FROM credentials; DELETE FROM invitations; DELETE FROM notifications')
    db.prepare('UPDATE devices SET revoked=? WHERE revoked IS NULL').run(Date.now())
    if(actor) audit(db,'access','撤销全部授权','全部设备、工具、推送绑定和待用配对码已失效。',actor)
    changed(db,'devices')
  })
}
