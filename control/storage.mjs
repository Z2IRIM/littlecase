import { join } from 'node:path'
import { existsSync, lstatSync, readdirSync, statfsSync } from 'node:fs'
import { dataPath } from '../server/data.mjs'

const data=dataPath(process.env.LC_DATA)
const MB=1e6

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

// Measure free space from the underlying filesystem, including reserved blocks in other usage.
export function storage(store) {
  const {bsize,blocks,bavail}=statfsSync(data)
  const db=['','-wal','-shm'].reduce((s,p)=>s+(existsSync(store.file+p)?usage(store.file+p):0),0)
  return {capacity:blocks*bsize/MB,free:bavail*bsize/MB,db,files:groups(store.db),
    fault:!!store.db.prepare("SELECT 1 FROM objects WHERE state='cleanup-failed' LIMIT 1").get(),
    missing:store.db.prepare("SELECT count(*) AS n FROM objects WHERE state='missing' AND expires>?").get(Date.now()).n,
    // Older desktop consoles still read these fields on every status refresh.
    snapshots:[],stage:null,extra:[]}
}
