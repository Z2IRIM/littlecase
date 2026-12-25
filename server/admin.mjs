import { openStore } from './data.mjs'
import { invite,clearConnections } from './devices.mjs'
import { exclusive,snapshot } from './maintenance.mjs'
import { limits } from './input.mjs'
import { cleanup } from './files.mjs'

// Provision, inspect or recover an instance locally. Never print codes to redirected output.
function run() {
  const [command,a,b] = process.argv.slice(2)
  const path = process.env.LC_DATA
  if (command==='backup' || command==='restore') {
    if (command==='backup') snapshot(path,a)
    else snapshot(a,path)
    console.log('已创建独立副本。使用副本时需重新配对设备。')
    return
  }
  const initial = command==='init' ? limits({hours:Number(a),mb:Number(b)}) : undefined
  const store = openStore(path,initial)
  const db = store.db
  let lock
  try {
    if (initial) console.log('实例已创建。使用 pair 生成首次配对码。')
    else if (command==='pair') {
      if (!process.stdout.isTTY) throw new Error('请在交互终端生成配对码')
      process.stdout.write('一次性配对码，5 分钟内有效\n'+invite(db).code+'\n')
    } else if (command==='reset-connections' && a==='--revoke-all') {
      clearConnections(db,'服务终端')
      console.log('设备和配对码已全部撤销。请使用 pair 重新接入。')
    } else if (command==='cleanup') {
      lock = exclusive(store.root)
      cleanup(store,true)
      console.table(db.prepare('SELECT state,count(*) AS total FROM objects GROUP BY state').all())
    } else throw new Error('支持 init、pair、backup、restore、cleanup、reset-connections --revoke-all')
  } finally { lock?.close(); db.close() }
}

process.umask(0o077)
try { run() }
catch (error) {
  console.error(error.code ? '管理操作失败，请检查路径、权限、数据完整性及实例状态' : error.message)
  process.exitCode=1
}
