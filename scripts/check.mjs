import { readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

// Parse application entry points without opening a network listener or a real database.
for (const dir of ['server','scripts','plugin','desktop']) {
  for (const name of readdirSync(dir)) {
    if (/\.[mc]js$/.test(name)) execFileSync(process.execPath,['--check',dir+'/'+name],{stdio:'inherit'})
  }
}
