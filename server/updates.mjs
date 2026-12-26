import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { Fault, requireThat } from './input.mjs'

// The operator places releases beside server/ in the read-only application mount.
const ios = fileURLToPath(new URL('../ios-updates', import.meta.url))
const windows = fileURLToPath(new URL('../windows-updates', import.meta.url))
const version = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/
const osVersion = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){1,2}$/
const invalid = '更新包配置无效'

// Do not follow links, devices or FIFOs even if a release was staged incorrectly.
async function releaseFile(directory,name) {
  const path = join(directory,name)
  requireThat((await lstat(path)).isFile(),invalid,503)
  return open(path,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
}

// Project the metadata onto a fixed wire format. Neither paths nor download URLs are configurable.
async function manifest(directory) {
  requireThat(await realpath(directory)===directory,invalid,503)
  const file = await releaseFile(directory,'stable.json')
  try {
    const info = await file.stat()
    requireThat(info.isFile() && info.size<=32768,invalid,503)
    const data = JSON.parse(await file.readFile('utf8'))
    requireThat(data && typeof data==='object',invalid,503)
    const {bundleID,version:release,build,minimumOS,sha256,bytes,notes} = data
    requireThat(typeof release==='string' && version.test(release) &&
      Number.isInteger(bytes) && bytes>0 && bytes<=(directory===ios?268435456:536870912) &&
      typeof sha256==='string' && /^[a-f0-9]{64}$/.test(sha256) &&
      typeof notes==='string' && notes.isWellFormed() && !notes.includes('\0') &&
      Buffer.byteLength(notes)<=8192,invalid,503)
    if(directory===windows){
      const {platform,signature}=data
      requireThat(platform==='win32-x64' && typeof signature==='string' && /^[A-Za-z0-9+/]{512}$/.test(signature),invalid,503)
      return {platform,version:release,sha256,bytes,notes,signature}
    }
    requireThat(bundleID==='org.littlecase.mobile' && Number.isInteger(build) && build>0 && build<=999999999 &&
      typeof minimumOS==='string' && osVersion.test(minimumOS),invalid,503)
    return {bundleID,version:release,build,minimumOS,sha256,bytes,notes}
  } finally { await file.close() }
}

// Only the current hash is retrievable. An intervening publication forces a fresh check.
export async function clientUpdate(req,res,path) {
  requireThat(req.headers.authorization,'需要已配对的设备',403)
  const missing = '未发布该版本'
  try {
    const win=path.startsWith('/api/updates/windows/')
    const directory=win?windows:ios
    const prefix=win?'/api/updates/windows/':'/api/updates/ios/'
    const info = await manifest(directory)
    const stable = path===prefix+'stable'
    const name = info.sha256+(win?'.zip':'.ipa')
    requireThat(stable || path===prefix+name,missing,404)
    const file = await releaseFile(directory,name)
    try {
      const stat = await file.stat()
      requireThat(stat.isFile() && stat.size===info.bytes,invalid,503)
      if (stable) return info
      const suffix=win?'win32-x64.zip':'iPhone-resign.ipa'
      res.setHeader('Content-Disposition','attachment; filename="LittleCase-'+info.version+'-'+suffix+'"')
      res.setHeader('Content-Type','application/octet-stream')
      res.setHeader('Content-Length',info.bytes)
      await pipeline(file.createReadStream({autoClose:false}),res)
    } finally { await file.close() }
  } catch (error) {
    if (error.code==='ENOENT') throw new Fault(404,missing)
    if (error instanceof SyntaxError) throw new Fault(503,invalid)
    throw error
  }
}
