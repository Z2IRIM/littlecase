import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, realpathSync, lstatSync, existsSync } from 'node:fs'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

export const webRoot = fileURLToPath(new URL('../web/dist/', import.meta.url))

// Resolve private storage independently of the process working directory.
export function dataPath(value) {
  if (!value || !isAbsolute(value)) throw new Error('请指定独立数据目录的绝对路径')
  const path = resolve(value)
  const rel = relative(resolve(webRoot,'..'), path)
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) throw new Error('数据不能放在 Web 目录')
  return path
}

// Restrict writes to application-owned directories, never linked directories.
export function folders(path, create = false) {
  const root = dataPath(path)
  if (create) mkdirSync(root, { mode: 0o700 })
  if (realpathSync(root) !== root) throw new Error('数据目录不能经过链接')
  const files = join(root, 'objects')
  const temp = join(root, 'incoming')
  for (const dir of [files, temp]) {
    if (create) mkdirSync(dir, { mode: 0o700 })
    if (!lstatSync(dir).isDirectory() || realpathSync(dir) !== dir) throw new Error('请检查存储目录')
  }
  const file = join(root, 'case.sqlite')
  if (!create && (!existsSync(file) || !lstatSync(file).isFile())) throw new Error('请先初始化实例')
  return { root, files, temp, file }
}

// Commit state and publication together. Callbacks are deliberately synchronous.
export function atomic(db, work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

// Only empty instances and known schema versions can be opened.
export function openStore(path, initial) {
  const paths = folders(path, Boolean(initial))
  const db = new DatabaseSync(paths.file, { timeout: 5000 })
  db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL')
  try {
    if (initial) atomic(db, () => {
      db.exec(schema)
      db.prepare('INSERT INTO policies(hours, mb) VALUES (?,?)').run(initial.hours, initial.mb)
    })
    if (db.prepare('PRAGMA user_version').get().user_version === 1) atomic(db,()=>db.exec(`
      CREATE TABLE IF NOT EXISTS notifications(
        device TEXT PRIMARY KEY REFERENCES devices(id), token TEXT UNIQUE NOT NULL, since INTEGER NOT NULL
      ) STRICT;
      PRAGMA user_version=2;
    `))
    if (db.prepare('PRAGMA user_version').get().user_version !== 2) throw new Error('数据库版本不兼容')
    db.exec(`CREATE TABLE IF NOT EXISTS management_events(
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
      detail TEXT NOT NULL, actor TEXT NOT NULL, result TEXT NOT NULL
    ) STRICT`)
    return { db, ...paths }
  } catch (error) {
    db.close()
    throw error
  }
}

const schema = `
CREATE TABLE devices(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, revoked INTEGER
) STRICT;
CREATE TABLE credentials(
  digest TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES devices(id),
  kind TEXT NOT NULL CHECK (kind IN ('web','owner','tool')), until INTEGER NOT NULL
) STRICT;
CREATE INDEX credentials_by_device ON credentials(device);
CREATE TABLE invitations(
  digest TEXT PRIMARY KEY, issuer TEXT REFERENCES devices(id), until INTEGER NOT NULL
) STRICT;
CREATE TABLE policies(
  version INTEGER PRIMARY KEY, hours INTEGER NOT NULL, mb INTEGER NOT NULL
) STRICT;
CREATE TABLE objects(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, bytes INTEGER NOT NULL, mime TEXT NOT NULL,
  policy INTEGER NOT NULL REFERENCES policies(version), created INTEGER NOT NULL, expires INTEGER NOT NULL,
  device TEXT NOT NULL REFERENCES devices(id), context TEXT NOT NULL, op TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'ready', UNIQUE(device,context,op)
) STRICT;
CREATE INDEX objects_expiry ON objects(state,expires);
CREATE TABLE incoming(id TEXT PRIMARY KEY) STRICT;
CREATE TABLE items(
  seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, created INTEGER NOT NULL,
  device TEXT NOT NULL REFERENCES devices(id), source TEXT NOT NULL, context TEXT NOT NULL,
  op TEXT NOT NULL, category TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL,
  payload TEXT NOT NULL, searchable TEXT NOT NULL, UNIQUE(device,context,op)
) STRICT;
CREATE TABLE interactions(
  item TEXT PRIMARY KEY REFERENCES items(id), result TEXT, operation TEXT, responder TEXT,
  submitted INTEGER, received INTEGER, cancelled INTEGER
) STRICT;
CREATE TABLE changes(seq INTEGER PRIMARY KEY, item TEXT, action TEXT NOT NULL) STRICT;
PRAGMA user_version=1;
`

// All processes, including the management command, publish through this journal.
export function changed(db, action, id = null) {
  db.prepare('INSERT INTO changes(action,item) VALUES (?,?)').run(action, id)
  db.exec('DELETE FROM changes WHERE seq <= (SELECT max(seq)-1000 FROM changes)')
}

// Get the current policy. Existing files retain the original policy version.
export function policy(db) {
  return db.prepare('SELECT * FROM policies ORDER BY version DESC LIMIT 1').get()
}

// Only call with operation summaries. Never store requests, credentials or exception texts.
export function audit(db,kind,title,detail,actor='管理页',result='成功') {
  db.prepare('INSERT INTO management_events(at,kind,title,detail,actor,result) VALUES (?,?,?,?,?,?)')
    .run(Date.now(),kind,title,detail,actor,result)
}
