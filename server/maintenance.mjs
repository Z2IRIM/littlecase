import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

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
