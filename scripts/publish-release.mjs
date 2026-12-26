import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,createReadStream,statSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {sshTarget} from '../desktop/ssh.mjs'
import {verifyRelease} from '../desktop/update-release.mjs'
import {connection} from '../plugin/vault.mjs'

// Compute the digest incrementally for large archives and HTTP responses.
async function digest(stream){
  const hash=createHash('sha256')
  for await(const part of stream)hash.update(part)
  return hash.digest('hex')
}

// The only shell argument is fixed, trusted repository source. No user or release data enters it.
function receiver(){
  const source=name=>readFileSync(new URL(name,import.meta.url),'utf8').replaceAll('\r\n','\n')
  const shared=source('publish-ios.py').split('\ndef main():')[0]
  const script=shared+'\n'+source('publish-managed.py')
  return 'if [ "$(id -u)" = 0 ]; then set --; else set -- sudo -n; fi; exec "$@" /usr/bin/python3 -I -B -c '+
    "'"+script.replaceAll("'","'\\''")+"'"
}

// Submit one upload only. An uncertain transport outcome must be verified before another write.
async function publish(profile,platform,release,file){
  const {exe,args,options}=sshTarget(profile)
  const child=spawn(exe,[...args,receiver()],options)
  let output=''
  child.stdout.on('data',chunk=>{if(output.length<1024)output+=chunk})
  child.stderr.resume()
  const result=new Promise((resolve,reject)=>{
    child.on('error',reject)
    child.on('close',code=>code===0?resolve():reject(new Error('Publication incomplete. Check stable first.')))
  })
  const line=JSON.stringify({origin:profile.origin,platform,release})+'\n'
  // Stream the metadata and archive without keeping the entire ZIP in the SSH process.
  async function* payload(){
    yield Buffer.from(line)
    yield* createReadStream(file)
  }
  await Promise.all([pipeline(payload(),child.stdin),result])
  if(JSON.parse(output).sha256!==release.sha256)throw new Error('Unexpected publication response')
}

// Match the full authorized download and deny anonymous access to the index and the binary.
async function verify(owner,platform,release){
  const base=owner.origin+'/api/updates/'+platform+'/'
  const names=['stable',release.sha256+(platform==='ios'?'.ipa':'.zip')]
  for(const name of names){
    const url=base+name
    const denied=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(30000)})
    await denied.body?.cancel()
    if(denied.status!==401)throw new Error('Anonymous access check failed')
    const response=await fetch(url,{redirect:'error',headers:{Authorization:'Bearer '+owner.token},signal:AbortSignal.timeout(3600000)})
    if(response.status!==200)throw new Error('Private request failed: '+response.status)
    if(name==='stable'){
      const meta=await response.json()
      if(platform==='windows')verifyRelease(meta)
      if(meta.sha256!==release.sha256||meta.bytes!==release.bytes||meta.notes!==release.notes)
        throw new Error('Different version online')
      console.log(platform,'stable',meta.version,meta.bytes)
    }else if(Number(response.headers.get('content-length'))!==release.bytes||await digest(response.body)!==release.sha256)
      throw new Error('Full download digest mismatch')
  }
  console.log(platform,'anonymous 401 x2, verified complete archive')
}

// Publish from the local operator account only. Paired clients have no write API.
async function main(){
  const [op,platform,file,hash,notes]=process.argv.slice(2)
  if(!['publish','verify'].includes(op)||!['ios','windows'].includes(platform)||!/^[a-f0-9]{64}$/i.test(hash))
    throw new Error('Expected publish|verify ios|windows archive sha256 notes.txt')
  const profile=JSON.parse(readFileSync(join(homedir(),'AppData/Roaming/LittleCase/management/admin.json')))
  const owner=connection('owner')
  if(owner.origin!==profile.origin||profile.auth!=='file')throw new Error('Check management profile')
  const sha256=await digest(createReadStream(file))
  if(hash.toLowerCase()!==sha256)throw new Error('Build digest mismatch')
  const release={bytes:statSync(file).size,notes:readFileSync(notes,'utf8').replaceAll('\r\n','\n').trim(),sha256}
  if(platform==='windows'){
    const signed=verifyRelease(JSON.parse(readFileSync(file+'.json')))
    if(Object.entries(release).some(([key,value])=>signed[key]!==value))throw new Error('Signed manifest mismatch')
    Object.assign(release,signed)
  }
  if(op==='publish')await publish(profile,platform,release,file)
  await verify(owner,platform,release)
}
main().catch(error=>{console.error('Release stopped',error.code??error.cause?.code??error.name);process.exitCode=1})
