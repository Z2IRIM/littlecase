import { randomUUID } from 'node:crypto'
import { atomic, audit, changed, policy } from './data.mjs'
import { content, key, limits, requireThat, shape } from './input.mjs'
import { devices, invitationId } from './devices.mjs'

// A single revision invalidates cached queries and is safe to put in event frames.
export function revision(db) {
  return db.prepare('SELECT coalesce(max(seq),0) AS n FROM changes').get().n
}

// Return just the identifiers needed to reconcile lost acknowledgements.
export function prior(db, actor, op) {
  return db.prepare('SELECT id,type,created FROM items WHERE device=? AND context=? AND op=?')
    .get(actor.id,actor.context,key(op))
}

// Called inside the same transaction as file publication or interaction creation.
export function publish(db, actor, op, entry) {
  const { source = actor.name, title, type, category, payload, terms = [] } = entry
  const id = randomUUID()
  const created = Date.now()
  const searchable = [title,source,payload.task,payload.project,payload.text,...terms].filter(Boolean).join(' ').normalize().toLowerCase()
  db.prepare('INSERT INTO items(id,created,device,source,context,op,category,type,title,payload,searchable) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,created,actor.id,source,actor.context,key(op),category,type,title,JSON.stringify(payload),searchable)
  changed(db,'create',id)
  return { id,type,created }
}

// Manual clipboard transfer preserves exact text. Generating a title never alters the original.
export function sendText(db, actor, body) {
  const { text, op } = shape(body,['text','op'])
  requireThat(content(text).trim().length,'请输入文字')
  return atomic(db, () => prior(db,actor,op) ?? publish(db,actor,op,{
    title: Array.from(text.trim().split(/\r?\n/)[0]).slice(0,100).join(''),
    category:'text',type:'text',payload:{text}
  }))
}

// Expose file availability without leaking a credential, storage path or operation key.
export function fileInfo(db, id) {
  const file = db.prepare('SELECT id,name,bytes,mime,created,expires,state FROM objects WHERE id=?').get(id)
  if (!file) return {id,state:'missing'}
  if (file.expires <= Date.now()) file.state='expired'
  // Older servers omit this flag. Tiny originals already cost less than an extra preview.
  if (file.state==='ready' && file.bytes>32768 && /^image\/(jpeg|png|gif|webp)$/.test(file.mime)) file.thumbnail=true
  return file
}

// Only owner queries include the authenticated sender ID. Display names may be identical.
function project(db, row, full) {
  const { id,seq,category,source,type,title,created } = row
  const data = JSON.parse(row.payload)
  const item = { id,seq,category,source,deviceId:row.device,type,title,created,task:data.task,project:data.project }
  if (data.file) item.file = fileInfo(db,data.file)
  if (data.attachments) item.attachments = data.attachments.map(a=>a.id ? fileInfo(db,a.id) : a)
  if (full) {
    item.text = data.text
    item.chart = data.chart
    item.verified = data.verified
    item.unverified = data.unverified
    item.fields = data.fields
  } else if (data.text) item.summary = Array.from(data.text).slice(0,120).join('')
  if (type === 'form' || type === 'question') {
    const request = db.prepare('SELECT result,submitted,received,cancelled FROM interactions WHERE item=?').get(id)
    item.status = request.cancelled ? 'cancelled' : request.received ? 'received' : request.submitted ? 'submitted' : 'open'
    if (full && request.result) item.result = JSON.parse(request.result)
  }
  return item
}

// The instance has one owner; only a verified owner channel reaches this read path.
export function detail(db, id) {
  const row = db.prepare('SELECT * FROM items WHERE id=?').get(key(id))
  requireThat(row,'内容不存在',404)
  return project(db,row,true)
}

// Search the complete visible history before keyset pagination and bound every expression.
export function list(db, body) {
  const { category,source,type,query='',before,anchor } = shape(body,['category','source','type','query','before','anchor'])
  const terms = content(query,512).normalize().toLowerCase().split(/\s+/).filter(Boolean)
  const where = ['seq <= ?']
  const top = anchor ?? db.prepare('SELECT coalesce(max(seq),0) AS n FROM items').get().n
  requireThat(Number.isSafeInteger(top) && top >= 0)
  const params = [top]
  for (const [column,value] of Object.entries({category,source,type})) {
    if (value == null || value === '') continue
    where.push(column+' = ?')
    params.push(content(value,100))
  }
  for (const term of terms) {
    where.push('instr(searchable,?) > 0')
    params.push(term)
  }
  const clause = where.join(' AND ')
  const total = db.prepare('SELECT count(*) AS n FROM items WHERE '+clause).get(...params).n
  const cursor = before ?? Number.MAX_SAFE_INTEGER
  requireThat(Number.isSafeInteger(cursor) && cursor > 0)
  const rows = db.prepare('SELECT * FROM items WHERE '+clause+' AND seq < ? ORDER BY seq DESC LIMIT 41').all(...params,cursor)
  const more = rows.length > 40
  const items = rows.slice(0,40).map(row=>project(db,row,false))
  const sources = db.prepare('SELECT DISTINCT source FROM items ORDER BY source').all().map(row=>row.source)
  return { items, total, sources, anchor:top, next:more ? items.at(-1).seq : null, revision:revision(db), now:Date.now() }
}

// All owner clients share the latest policy; stale devices never change past records.
export function updatePolicy(db, body, actor='管理页',expectedVersion) {
  const { hours,mb } = limits(body)
  return atomic(db, () => {
    if(expectedVersion!==undefined) requireThat(policy(db).version===expectedVersion,'规则已变更，请刷新后重试',409)
    db.prepare('INSERT INTO policies(hours,mb) VALUES(?,?)').run(hours,mb)
    audit(db,'rules','保存文件规则',`新上传的文件保留 ${hours} 小时，单件上限 ${mb} MB。`,actor)
    changed(db,'policy')
    return policy(db)
  })
}

// Keep account connection details out of the tool API.
export function session(db, actor) {
  const pending=db.prepare('SELECT digest FROM invitations WHERE issuer=? AND until>?').all(actor.id,Date.now())
  return { id:actor.id, name:actor.name, policy:policy(db), devices:devices(db), revision:revision(db),
    pending:pending.map(row=>invitationId(row.digest)),now:Date.now() }
}
