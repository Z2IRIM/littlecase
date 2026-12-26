import {createPublicKey,verify} from 'node:crypto'
import {readFileSync} from 'node:fs'

const version=/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/
const key=createPublicKey({format:'jwk',key:JSON.parse(readFileSync(new URL('./update-key.json',import.meta.url)))})

// Trust only the local publisher. The server can never select a URL, filename or program.
export function verifyRelease(data){
  const {platform,version:release,bytes,sha256,notes,signature}=data??{}
  if(platform!=='win32-x64'||typeof release!=='string'||!version.test(release)||
    !Number.isSafeInteger(bytes)||bytes<=0||bytes>536870912||
    typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256)||
    typeof notes!=='string'||!notes.isWellFormed()||notes.includes('\0')||Buffer.byteLength(notes)>8192||
    typeof signature!=='string'||!/^[A-Za-z0-9+/]{512}$/.test(signature))throw new Error('Invalid manifest')
  const message=['LittleCase/Windows/v1',platform,release,bytes,sha256,notes].join('\n')
  if(!verify('sha256',Buffer.from(message),key,Buffer.from(signature,'base64')))throw new Error('Invalid signature')
  return {platform,version:release,bytes,sha256,notes,signature}
}

// Compare integer components instead of lexically ordering 0.10 and 0.9.
export function newer(candidate,current){
  if(!version.test(candidate)||!version.test(current))return false
  const before=current.split('.').map(Number)
  for(const [i,n] of candidate.split('.').map(Number).entries())if(n!==before[i])return n>before[i]
  return false
}
