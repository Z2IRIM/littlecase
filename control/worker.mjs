import { openStore, atomic, audit, changed, policy } from '../server/data.mjs'
import { clearConnections, invitationId, invite, revoke } from '../server/devices.mjs'
import { updatePolicy } from '../server/inbox.mjs'
import { cleanup } from '../server/files.mjs'
import { exclusive } from '../server/maintenance.mjs'
import { Fault, key, requireThat } from '../server/input.mjs'
import { create, initialize, remove, storage, verify } from './vault.mjs'

const actions={
  issue:['access','生成配对码'],cancel:['access','作废配对码'],revoke:['access','撤销设备授权'],reset:['access','撤销全部授权'],
  policy:['rules','保存文件规则'],cleanup:['disk','复核并清理'],backup:['backups','创建并校验备份'],
  verify:['backups','校验备份'],delete:['backups','删除备份'],stage:['backups','恢复到新目录'],
  discard:['backups','放弃恢复副本'],activate:['backups','切换恢复副本'],
  start:['overview','启动服务'],restart:['overview','重启服务'],check:['overview','检查服务'],
  upgrade:['overview','更新服务端']
}

// Resolve effective authorization per channel without disclosing credential digests.
function authorizations(db,now) {
  const devices=db.prepare(`SELECT d.id,d.name,d.created,d.revoked,
    max(CASE WHEN c.kind='tool' THEN c.until END) AS tool,
    max(CASE WHEN c.kind!='tool' THEN c.until END) AS lease, max(c.kind='web') AS web
    FROM devices d LEFT JOIN credentials c ON c.device=d.id GROUP BY d.id ORDER BY d.created DESC`).all()
  const people=devices.map(d=>{
    const ended=d.revoked??Math.max(d.tool,d.lease)
    const state=d.revoked?'已撤销':ended<=now?'已过期':''
    return {...d,ended,state,kind:d.web?'browser':d.tool?'pc':'phone'}
  })
  const codes=db.prepare('SELECT * FROM invitations WHERE until>? ORDER BY until DESC').all(now)
    .map(c=>({id:invitationId(c.digest),issuer:c.issuer??'admin',born:c.until-300000,until:c.until}))
  return {people,codes}
}

// Read a coherent snapshot with bounded, filtered audit pages.
function status(store,query) {
  const db=store.db, checked=Date.now()
  const {filter='',result='',page=0}=query
  requireThat(['','access','rules','disk','backups','overview'].includes(filter)
    && ['','成功','失败'].includes(result) && Number.isSafeInteger(page) && page>=0 && page<1e9)
  db.exec('BEGIN')
  try {
    const where=" FROM management_events WHERE (?='' OR kind=?) AND (?='' OR result=?)"
    const args=[filter,filter,result,result]
    const count=db.prepare('SELECT count(*) AS n'+where).get(...args).n
    const current=Math.min(page,Math.max(0,Math.ceil(count/5)-1))
    const events=db.prepare('SELECT *'+where+' ORDER BY id DESC LIMIT 5 OFFSET ?').all(...args,current*5)
    const updated=db.prepare("SELECT at FROM management_events WHERE kind='rules' AND result='成功' ORDER BY id DESC LIMIT 1").get()?.at
    const integrity=db.prepare('PRAGMA quick_check(1)').get().quick_check==='ok'
    return {...storage(store),...authorizations(db,checked),policy:policy(db),events,count,checked,current,updated,integrity}
  } finally { db.exec('ROLLBACK') }
}

// Match the exact outstanding invitation again inside the write transaction.
function cancel(db,id) {
  atomic(db,()=>{
    const record=db.prepare('SELECT digest FROM invitations WHERE until>?').all(Date.now())
      .find(row=>invitationId(row.digest)===id)
    requireThat(record,'配对码已使用或已失效')
    db.prepare('DELETE FROM invitations WHERE digest=?').run(record.digest)
    audit(db,'access','作废配对码','指定的一次性配对码已失效，设备授权保持不变。')
    changed(db,'devices')
  })
}

// Prevent concurrent maintenance, including direct offline CLI operations.
function sweep(store) {
  const lock=exclusive(store.root)
  try {
    const due=store.db.prepare("SELECT count(*) AS n FROM objects WHERE expires<=? AND state!='removed'").get(Date.now()).n
    cleanup(store,true)
    requireThat(!store.db.prepare("SELECT 1 FROM objects WHERE state='cleanup-failed'").get(),'部分原件清理失败，请检查存储权限')
    return '已复核原件，处理 '+due+' 份到期记录。'
  } finally { lock.close() }
}

// Accept only known operations. Lifecycle commands and final restore logging are orchestrated by the host.
function processRequest(store,request) {
  const {op,id,phase}=request
  const db=store.db
  if(op==='status') return status(store,request)
  requireThat(Object.hasOwn(actions,op))
  const [kind,title]=actions[op]
  if(phase==='failed') {
    audit(db,kind,title,'操作或服务复核未完成，请检查实例状态。','管理页','失败')
    return {}
  }
  let detail
  switch(op) {
    case 'issue': return {grant:invite(db,null,'管理页')}
    case 'cancel': cancel(db,id); return {}
    case 'revoke': revoke(db,key(id)); return {}
    case 'reset': clearConnections(db,'管理页'); return {}
    case 'policy':
      requireThat(Number.isSafeInteger(request.version))
      updatePolicy(db,{hours:request.hours,mb:request.mb},'管理页',request.version)
      return {}
    case 'cleanup': detail=sweep(store); break
    case 'backup': {
      const created=create()
      audit(db,kind,title,'已生成独立副本，未保留设备凭据、待用配对码或推送令牌。')
      return {created}
    }
    case 'verify': verify(id); detail='数据库完整性、原件清单、长度及内容校验通过。'; break
    case 'delete': remove(id); detail='指定备份已删除，当前数据保持不变。'; break
    case 'stage': create(key(id)); detail='副本已复核。当前实例仍在使用。'; break
    case 'discard': remove(id,true); detail='已放弃待切换副本。'; break
    case 'activate':
      if(phase==='preflight') { verify(id,true); return {} }
      requireThat(phase==='completed')
      detail='已切换到恢复副本，原实例已保留。需要重新配对设备。'
      break
    case 'upgrade':
      requireThat(phase==='completed')
      detail='版本切换成功，已复核 HTTPS、数据及设备授权。'
      break
    case 'check': case 'restart': case 'start':
      requireThat(phase==='completed')
      detail='容器和 HTTPS 入口已复核。'
      break
  }
  audit(db,kind,title,detail)
  return {}
}

// One bounded request per unprivileged process. Never expose OS or SQLite errors to the renderer.
function execute(input) {
  initialize()
  const store=openStore(process.env.LC_DATA)
  try {
    return processRequest(store,input)
  } catch(error) {
    if(Object.hasOwn(actions,input.op) && input.phase!=='failed') {
      audit(store.db,...actions[input.op],'操作未完成，请核对状态、空间和数据完整性。','管理页','失败')
    }
    throw error
  } finally { store.db.close() }
}

process.umask(0o077)
try {
  const bytes=[]
  for await (const part of process.stdin) bytes.push(part)
  const request=JSON.parse(Buffer.concat(bytes).toString('utf8'))
  process.stdout.write(JSON.stringify({ok:true,...execute(request)}))
} catch(error) {
  process.stdout.write(JSON.stringify({ok:false,error:error instanceof Fault?error.message:'未完成操作，请核对服务、存储空间和副本完整性。'}))
}
