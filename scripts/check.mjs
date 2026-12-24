import { readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

// Parse application entry points without opening a network listener or a real database.
for (const dir of ['server','scripts','plugin']) {
  if (dir === 'plugin' && !readdirSync('.').includes(dir)) continue
  for (const name of readdirSync(dir,{recursive:true})) {
    if (name.endsWith('.mjs')) execFileSync(process.execPath,['--check',dir+'/'+name],{stdio:'inherit'})
  }
}
