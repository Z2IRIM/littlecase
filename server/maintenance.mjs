import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, constants, existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { folders,openStore } from './data.mjs'
import { cleanup,objectPath } from './files.mjs'
import { clearConnections } from './devices.mjs'

// Hold an OS-backed SQLite lock so crash recovery never races a different file writer.
export function exclusive(root) {
  const lock = new DatabaseSync(join(root,'run.sqlite'),{timeout:0})
  try {
    lock.exec('BEGIN EXCLUSIVE')
    return lock
  } catch {
    lock.close()
    throw new Error('请先停止正在使用此数据目录的服务')
  }
}

// Copy into a new directory only. A partial copy has no ready database.
export function snapshot(source, target) {
  const from = folders(source)
  const lock = exclusive(from.root)
  let store,copy
  try {
    store = openStore(source)
    const dest = folders(target,true)
    const staging = join(dest.root,'snapshot.sqlite')
    store.db.prepare('VACUUM INTO ?').run(staging)
    copy = new DatabaseSync(staging)
    clearConnections(copy)
    copy.exec('VACUUM')
    if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('快照校验失败')
    for (const {id} of copy.prepare("SELECT id FROM objects WHERE state='ready' AND expires>?").all(Date.now())) {
      const file = objectPath(from.files,id)
      if (!existsSync(file)) throw new Error('存在缺失原件，请先检查数据')
      copyFileSync(file,objectPath(dest.files,id),constants.COPYFILE_EXCL)
    }
    cleanup({...dest, db:copy},true)
    copy.close()
    copy = null
    copyFileSync(staging,dest.file,constants.COPYFILE_EXCL)
    unlinkSync(staging)
  } finally {
    copy?.close()
    store?.db.close()
    lock.close()
  }
}
