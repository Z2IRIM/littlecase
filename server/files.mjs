import { randomUUID } from 'node:crypto'
import { join,extname } from 'node:path'
import { open,rename } from 'node:fs/promises'
import { lstatSync,unlinkSync,existsSync,realpathSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { atomic, changed, policy } from './data.mjs'
import { publish, fileInfo, prior } from './inbox.mjs'
import { valid } from './devices.mjs'
import { Fault,key,label,requireThat } from './input.mjs'

// Detect a narrow allowlist from bytes. Other files remain downloadable as opaque data.
function sniff(prefix, name) {
  const magic = prefix.toString('hex',0,12)
  if (magic.startsWith('89504e470d0a1a0a')) return 'image/png'
  if (magic.startsWith('ffd8ff')) return 'image/jpeg'
  if (/^47494638(37|39)61/.test(magic)) return 'image/gif'
  if (/^52494646.{8}57454250/.test(magic)) return 'image/webp'
  if (magic.startsWith('255044462d')) return 'application/pdf'
  if (magic.startsWith('494433') || /^ff(f|e)[a-b3]/.test(magic)) return 'audio/mpeg'
  if (/^52494646.{8}57415645/.test(magic)) return 'audio/wav'
  if (/^.{8}66747970(69736f|6d7034|617663)/.test(magic)) return 'video/mp4'
  if (magic.startsWith('1a45dfa3') && prefix.includes('webm')) return 'video/webm'
  if (/^\.(txt|md|json|csv|log|tsv|js|ts|css|py|html|xml)$/i.test(extname(name)) && !prefix.includes(0)) {
    try {
      new TextDecoder('utf-8',{fatal:true}).decode(prefix,{stream:true})
      return 'text/plain'
    } catch { /* Binary file with a misleading extension. */ }
  }
  return 'application/octet-stream'
}

// User-provided names are display data and never form a path.
function uploadName(req) {
  let name
  try { name = decodeURIComponent(req.headers['x-file-name'] ?? '') }
  catch { throw new Fault(422,'文件名编码无效') }
  name = label(name,255)
  requireThat(!/[\\/:*?"<>|]/.test(name) && !/^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(name) && !name.endsWith('.'),'请更换文件名')
  return name
}

// Validate the original storage root and UUID on every destructive or readable path.
export function objectPath(root,id) {
  const path = join(root,key(id))
  requireThat(realpathSync(root)===root,'存储目录无法使用',503)
  if (existsSync(path)) requireThat(lstatSync(path).isFile() && realpathSync(path)===path,'原件无法使用',410)
  return path
}

// Cleanup is driven only by entries previously recorded in the upload journal.
function abandon(store,id) {
  const { db,files,temp } = store
  if (!db.prepare('SELECT id FROM incoming WHERE id=?').get(id)) return
  for (const dir of [files,temp]) {
    const path = objectPath(dir,id)
    if (existsSync(path)) unlinkSync(path)
  }
  db.prepare('DELETE FROM incoming WHERE id=?').run(id)
}

// Run with an exclusive writer at startup. Retry failed removals on subsequent sweeps.
export function cleanup(store, startup = false) {
  const { db,files } = store
  if (startup) {
    for (const {id} of db.prepare('SELECT id FROM incoming').all()) abandon(store,id)
    for (const {id,bytes} of db.prepare("SELECT id,bytes FROM objects WHERE state='ready'").all()) {
      const path = objectPath(files,id)
      if (!existsSync(path) || lstatSync(path).size !== bytes) {
        db.prepare("UPDATE objects SET state='missing' WHERE id=?").run(id)
        changed(db,'files')
      }
    }
  }
  store.thumbnails?.prune()
  const expired = db.prepare("SELECT id,state FROM objects WHERE expires<=? AND state!='removed'").all(Date.now())
  for (const {id,state} of expired) {
    let next = 'removed'
    try {
      const path = objectPath(files,id)
      if (existsSync(path)) unlinkSync(path)
    } catch { next='cleanup-failed' }
    if (state !== next) db.prepare('UPDATE objects SET state=? WHERE id=?').run(next,id)
  }
  if (expired.some(row=>row.state==='ready')) changed(db,'files')
}

// Coalesce TLS fragments into bounded disk writes. Await each flush and sync before publication.
async function receive(req, path, maxBytes, guard) {
  const handle = await open(path,'wx',0o600)
  let bytes = 0
  const buffer = Buffer.allocUnsafe(128 * 1024)
  let used = 0
  let prefix
  let nextCheck = 0
  try {
    for await (const part of req.iterator({destroyOnReturn:false})) {
      bytes += part.length
      requireThat(bytes<=maxBytes,'超过单文件上限',413)
      if (Date.now()>=nextCheck) {
        guard()
        nextCheck = Date.now()+1000
      }
      let offset = 0
      while (offset < part.length) {
        const count = part.copy(buffer,used,offset)
        offset += count
        used += count
        if (used === buffer.length) {
          prefix ??= Buffer.from(buffer.subarray(0,8192))
          await handle.writeFile(buffer)
          used = 0
        }
      }
    }
    requireThat(req.complete,'上传中断',400)
    prefix ??= Buffer.from(buffer.subarray(0,Math.min(used,8192)))
    if (used) await handle.writeFile(buffer.subarray(0,used))
    await handle.sync()
    return { bytes,prefix }
  } finally { await handle.close() }
}

// A retry returns the first successful publication without duplicating a file or item.
export function uploadReceipt(db, actor, op) {
  const file = db.prepare('SELECT id FROM objects WHERE device=? AND context=? AND op=?')
    .get(actor.id,actor.context,key(op))
  if (!file) return null
  return { ...prior(db,actor,op), file:fileInfo(db,file.id) }
}

// The agent may stage independent attachments. Only owner or standalone transfers add a list row.
export async function upload(store, actor, req) {
  const { db,files,temp } = store
  const op = key(req.headers['x-operation'])
  const name = uploadName(req)
  const existing = uploadReceipt(db,actor,op)
  if (existing) return existing
  requireThat(!prior(db,actor,op),'该操作已处理',409)
  const rule = policy(db)
  const maximum = rule.mb * 1_000_000
  requireThat(req.headers['content-type']==='application/octet-stream' && !req.headers['content-encoding'],'文件传输格式无效',415)
  requireThat(Number(req.headers['content-length'] ?? 0)<=maximum,'超过单文件上限',413)
  const id = randomUUID()
  const pending = objectPath(temp,id)
  const guard = () => requireThat(valid(db,actor),'设备连接已失效',401)
  db.prepare('INSERT INTO incoming VALUES (?)').run(id)
  try {
    const {bytes,prefix} = await receive(req,pending,maximum,guard)
    await rename(pending,objectPath(files,id))
    return atomic(db, () => {
      guard()
      const saved = uploadReceipt(db,actor,op)
      if (saved) return saved
      const created = Date.now()
      db.prepare('INSERT INTO objects(id,name,bytes,mime,policy,created,expires,device,context,op) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(id,name,bytes,sniff(prefix,name),rule.version,created,created+rule.hours*3600000,actor.id,actor.context,op)
      db.prepare('DELETE FROM incoming WHERE id=?').run(id)
      if (!actor.tool) publish(db,actor,op,{ title:name,type:'file',category:'file',payload:{file:id} })
      return uploadReceipt(db,actor,op)
    })
  } finally {
    try { abandon(store,id) } catch { console.warn('上传临时文件待清理') }
  }
}

// Recheck the journal and actual regular file even for a cached or conditional response.
function readable(store,id) {
  const file = fileInfo(store.db,key(id))
  requireThat(file.state==='ready',file.state==='expired'?'文件已过期':'原件不可用',410)
  const path = objectPath(store.files,id)
  requireThat(existsSync(path) && lstatSync(path).size===file.bytes,'原件不可用',410)
  return {file,path}
}

// Check authorization again after asynchronous conversion. A thumbnail is never a download receipt.
export async function thumbnail(store,req,res,id,actor) {
  const {file,path} = readable(store,id)
  requireThat(file.thumbnail,'没有缩略图',415)
  const tag = 'W/"thumb-v1-'+file.id+'"'
  res.setHeader('ETag',tag)
  if (req.headers['if-none-match']===tag) {
    res.writeHead(304).end()
    return
  }
  const bytes = await store.thumbnails.get(file,path)
  if (res.destroyed) return
  requireThat(valid(store.db,actor),'设备连接已失效',401)
  readable(store,id)
  res.writeHead(200,{'Content-Type':'image/webp','Content-Length':bytes.length,
    'Content-Security-Policy':"default-src 'none'; sandbox"})
  res.end(bytes)
}

// Support byte ranges for audio/video without exposing a public static file URL.
export async function download(store, req, res, id, preview) {
  const {file,path} = readable(store,id)
  requireThat(!preview || file.mime!=='application/octet-stream','仅支持下载',415)
  let start = 0, end = file.bytes-1
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
    requireThat(match && (match[1] || match[2]),'范围无效',416)
    if (match[1]) {
      start = Number(match[1])
      if (match[2]) end = Math.min(Number(match[2]),end)
    } else start = Math.max(0,file.bytes - Number(match[2]))
    requireThat(start<=end,'范围无效',416)
    res.statusCode = 206
    res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+file.bytes)
  }
  const handle = await open(path,'r')
  try {
    const name = encodeURIComponent(file.name).replace(/'/g,'%27')
    res.setHeader('Content-Disposition',(preview?'inline':'attachment')+"; filename*=UTF-8''"+name)
    res.setHeader('Content-Type',preview ? file.mime+(file.mime==='text/plain'?'; charset=utf-8':'') : 'application/octet-stream')
    res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox")
    res.setHeader('Accept-Ranges','bytes')
    res.setHeader('Content-Length',end-start+1)
    if (!file.bytes) res.end()
    else await pipeline(handle.createReadStream({start,end,autoClose:false}),res)
  } finally { await handle.close() }
}
