import { createHash, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { closeSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync,
  readSync, readdirSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs'
import { dataPath, folders, openStore, policy } from '../server/data.mjs'
import { cleanup, objectPath } from '../server/files.mjs'
import { key, requireThat } from '../server/input.mjs'
import { snapshot } from '../server/maintenance.mjs'

const data=dataPath(process.env.LC_DATA)
const vault=dataPath(process.env.LC_VAULT)
const backupRoot=join(vault,'backups')
const stageRoot=join(vault,'stage')
const previous=join(vault,'previous')
const MB=1e6

// All backup, restore and deletion paths stay below the configured private vault.
function directory(path) {
  requireThat(lstatSync(path).isDirectory() && realpathSync(path)===path,'副本路径异常')
  return path
}

// Create private directories only under the provisioned vault.
export function initialize() {
  directory(vault)
  for(const path of [backupRoot,stageRoot,previous]) {
    if(!existsSync(path)) mkdirSync(path,{mode:0o700})
    directory(path)
  }
}

// Report logical sizes, excluding links and non-files.
function usage(path) {
  const entry=lstatSync(path)
  if(entry.isFile()) return entry.size/MB
  if(!entry.isDirectory()) return 0
  return readdirSync(path).reduce((total,name)=>total+usage(join(path,name)),0)
}

// Aggregate live and expired files without exposing their names or item contents.
export function groups(db) {
  return db.prepare(`SELECT CASE WHEN context='' THEN '普通文件' ELSE 'Agent 附件' END AS type,
    count(*) AS count,sum(bytes)/1e6 AS size,min(expires) AS until FROM objects
    WHERE state IN ('ready','cleanup-failed') GROUP BY context='', expires<=?`).all(Date.now())
}

// Stream the bytes into one deterministic manifest, including UUIDs and lengths.
function include(hash,path,label) {
  const stat=lstatSync(path)
  requireThat(stat.isFile() && realpathSync(path)===path,'备份文件异常')
  hash.update(label+':'+stat.size+':')
  const fd=openSync(path,'r'), block=Buffer.allocUnsafe(128*1024)
  try {
    let length
    while((length=readSync(fd,block))>0) hash.update(block.subarray(0,length))
  } finally { closeSync(fd) }
  return stat.size
}

// A usable snapshot has intact, matching originals and contains no reusable authorizations.
function inspect(path) {
  const {file,files}=folders(path)
  const hash=createHash('sha256')
  const db=new DatabaseSync(file,{readOnly:true})
  try {
    db.exec('PRAGMA trusted_schema=OFF')
    requireThat(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok'
      && !db.prepare('PRAGMA foreign_key_check').get(),'数据库校验失败')
    for(const table of ['credentials','notifications','invitations']) {
      requireThat(!db.prepare('SELECT 1 FROM '+table+' LIMIT 1').get(),'副本含有授权信息')
    }
    const objects=db.prepare("SELECT id,bytes,expires FROM objects WHERE state='ready' ORDER BY id").all()
    const base=include(hash,file,'database')
    for(const row of objects) {
      requireThat(include(hash,objectPath(files,row.id),row.id)===row.bytes,'原件长度不一致')
    }
    requireThat(readdirSync(files).length===objects.length,'原件清单不匹配')
    return {hash:hash.digest('hex'),policy:policy(db),db:base/MB,objects}
  } finally { db.close() }
}

// Save metadata outside the data directory so it never becomes part of a live instance.
function save(path,meta) {
  const tmp=join(path,'meta-'+randomUUID())
  writeFileSync(tmp,JSON.stringify(meta),{flag:'wx',mode:0o600})
  renameSync(tmp,join(path,'meta.json'))
}

// Read only our own regular manifest files.
function metadata(path) {
  const file=join(directory(path),'meta.json')
  requireThat(lstatSync(file).isFile(),'无法读取副本信息')
  return JSON.parse(readFileSync(file,'utf8'))
}

// List by snapshot time. A damaged manifest must not hide other recoverable copies.
function list(root) {
  const results=[]
  for(const id of readdirSync(root)) {
    if(!/^[a-f0-9-]{36}$/.test(id)) continue
    const path=directory(join(root,key(id)))
    try {
      const {at,status,objects,db,policy}=metadata(path)
      const live=objects.filter(o=>o.expires>Date.now()).length
      results.push({id,at,status,db,policy,bad:status==='校验失败',size:usage(path),
        files:[{count:live,until:Number.MAX_SAFE_INTEGER},{count:objects.length-live,until:0}]})
    } catch {
      results.push({id,bad:true,at:lstatSync(path).mtimeMs,status:'校验失败',files:[],size:usage(path)})
    }
  }
  return results.sort((a,b)=>b.at-a.at)
}

// Measure free space from the underlying filesystem, including reserved blocks in other usage.
export function storage(store) {
  const {bsize,blocks,bavail}=statfsSync(data)
  const db=['','-wal','-shm'].reduce((s,p)=>s+(existsSync(store.file+p)?usage(store.file+p):0),0)
  return {capacity:blocks*bsize/MB,free:bavail*bsize/MB,db,files:groups(store.db),
    fault:!!store.db.prepare("SELECT 1 FROM objects WHERE state='cleanup-failed' LIMIT 1").get(),
    missing:store.db.prepare("SELECT count(*) AS n FROM objects WHERE state='missing' AND expires>?").get(Date.now()).n,
    snapshots:list(backupRoot),stage:list(stageRoot)[0]??null,
    extra:readdirSync(previous).map(id=>({size:usage(join(previous,id))}))}
}

// Recheck file contents each time, including before both restore steps.
export function verify(id,stage=false) {
  const path=directory(join(stage?stageRoot:backupRoot,key(id)))
  const meta=metadata(path)
  try {
    const info=inspect(join(path,'data'))
    requireThat(info.hash===meta.hash,'校验失败，原件或数据库有变化')
    save(path,{...meta,...info,status:'已校验'})
    return {path,info,at:meta.at}
  } catch(error) {
    save(path,{...meta,status:'校验失败'})
    throw error
  }
}

// Publish only a complete, verified snapshot or stage. An incomplete job never appears ready.
export function create(backupID) {
  const staging=backupID!==undefined
  if(staging) requireThat(!list(stageRoot).length,'请先处理已有恢复副本')
  const base=staging?stageRoot:backupRoot
  const id=randomUUID(), temp=join(base,'.building-'+id)
  mkdirSync(temp,{mode:0o700})
  try {
    const target=join(temp,'data')
    let at=Date.now()
    if(staging) {
      const backup=verify(backupID)
      at=backup.at
      const from=folders(join(backup.path,'data')), dest=folders(target,true)
      copyFileSync(from.file,dest.file,constants.COPYFILE_EXCL)
      const now=Date.now()
      for(const file of backup.info.objects) {
        if(file.expires>now) copyFileSync(objectPath(from.files,file.id),objectPath(dest.files,file.id),constants.COPYFILE_EXCL)
      }
      const copy=openStore(target)
      try { cleanup(copy,true) } finally { copy.db.close() }
    } else snapshot(data,target)
    const info=inspect(target)
    save(temp,{at,...info,status:'已校验'})
    renameSync(temp,join(base,id))
    return id
  } finally { if(existsSync(temp)) rmSync(directory(temp),{recursive:true}) }
}

// Only delete a specifically selected backup or stage, never live or retired data.
export function remove(id,stage=false) {
  const selected=directory(join(stage?stageRoot:backupRoot,key(id)))
  rmSync(selected,{recursive:true})
}
