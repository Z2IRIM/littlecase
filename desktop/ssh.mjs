import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash,randomUUID} from 'node:crypto'
import {homedir} from 'node:os'
import {join,isAbsolute,dirname,resolve} from 'node:path'
import {existsSync,readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {isIP} from 'node:net'

const execute=promisify(execFile)
const windows=process.platform==='win32'
const bin=windows?join(process.env.SystemRoot,'System32','OpenSSH'):'/usr/bin'
const config=join(homedir(),'.ssh','config')
const legacy=windows?join(process.env.LOCALAPPDATA,'Programs','LittleCaseConsole','host.conf'):''
const commands={
  probe:'python3 -I -B -u -',
  manage:'/opt/littlecase/console'
}
const options=['BatchMode=yes','StrictHostKeyChecking=yes','ClearAllForwardings=yes','ForwardAgent=no',
  'ForwardX11=no','PermitLocalCommand=no','ControlMaster=no','ControlPath=none','ConnectTimeout=12',
  'ServerAliveInterval=12','ServerAliveCountMax=3','UpdateHostKeys=no','LogLevel=ERROR']
const ident=/^[a-z0-9_][a-z0-9._-]{0,127}$/i
const hostPattern=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
const hash=key=>createHash('sha256').update(key).digest('hex')

// Map SSH diagnostics to safe fixed codes. No raw command output goes to the UI.
export class SetupFailure extends Error {}
export function ensure(ok,reason='invalid'){
  if(!ok)throw new SetupFailure(reason)
}

// Only names of explicit, trusted local profiles are offered to the renderer.
export function profiles(){
  const list=[]
  if(legacy&&existsSync(legacy))list.push({id:'legacy',label:'本机 LittleCase 管理连接'})
  try {
    const aliases=new Set()
    for(const line of readFileSync(config,'utf8').split(/\r?\n/)){
      const group=/^\s*Host\s+([^#]+)$/i.exec(line.split('#')[0])
      if(group)for(const item of group[1].trim().split(/\s+/))if(ident.test(item))aliases.add(item)
    }
    for(const name of aliases)list.push({id:'saved:'+name,label:name})
  }catch{}
  return list
}

// Share the pinned OpenSSH transport with the source-only release operator.
export function sshTarget(profile){
  const args=['-T']
  const env={...process.env}
  delete env.SSH_ASKPASS
  delete env.SSH_ASKPASS_REQUIRE
  let target
  if(profile.id==='manual'){
    const {host,port,account,auth,known,key}=profile
    validateManual(profile)
    ensure(isAbsolute(known)&&existsSync(known),'identity')
    args.push('-F','none','-p',String(port),'-l',account,'-o','GlobalKnownHostsFile=none',
      '-o','UserKnownHostsFile="'+known.replaceAll('\\','/')+'"','-o','HostKeyAlgorithms=ssh-ed25519')
    if(auth==='file'){
      ensure(key&&isAbsolute(key)&&existsSync(key),'key')
      args.push('-o','IdentitiesOnly=yes','-i',key)
    }
    if(auth==='password'){
      args.push('-o','BatchMode=no','-o','PreferredAuthentications=password','-o','NumberOfPasswordPrompts=1')
      env.SSH_ASKPASS=fileURLToPath(new URL(windows?'./askpass.exe':'./askpass.command',import.meta.url))
      ensure(existsSync(env.SSH_ASKPASS),'key')
      env.SSH_ASKPASS_REQUIRE='force'
      env.DISPLAY=env.DISPLAY||'local'
    }
    target=host
  }else{
    ensure(profiles().some(p=>p.id===profile.id),'profile')
    if(profile.id==='legacy'){
      args.push('-F',legacy)
      target='littlecase-vps'
    }else target=profile.id.slice(6)
  }
  args.push(...options.flatMap(item=>['-o',item]),target)
  return {exe:join(bin,windows?'ssh.exe':'ssh'),args,options:{env,windowsHide:true,stdio:['pipe','pipe','pipe']}}
}

// Limit remote execution to the packaged preflight or fixed private management entry.
export function launch(profile,operation){
  ensure(Object.hasOwn(commands,operation))
  const {exe,args,options}=sshTarget(profile)
  const command=commands[operation]
  const remote='if [ "$(id -u)" = 0 ]; then exec '+command+'; else exec sudo -n '+command+'; fi'
  return spawn(exe,[...args,remote],options)
}

// Validate manual destination parameters before they enter an OpenSSH argument list.
function validateManual({host,port,account,auth}){
  ensure(typeof host==='string'&&host.length<=253&&(isIP(host)||hostPattern.test(host)))
  ensure(Number.isSafeInteger(port)&&port>0&&port<=65535&&typeof account==='string'&&ident.test(account))
  ensure(['key','password','file'].includes(auth))
}

// Reuse only the original installer's host pin and identity reference, independently of the old app.
export function importLegacy(root,profile){
  if(profile.id!=='legacy')return profile
  ensure(legacy&&existsSync(legacy),'profile')
  const lines=readFileSync(legacy,'utf8').trim().split(/\r?\n/).map(line=>line.trim())
  const field=name=>lines.filter(line=>line.startsWith(name+' '))
  ensure(field('Host').length===1&&lines[0]==='Host littlecase-vps','profile')
  const value=name=>{
    const fields=field(name)
    ensure(fields.length===1,'profile')
    return fields[0].slice(name.length+1).replace(/^"([^"]+)"$/,'$1')
  }
  const host=value('HostName')
  const binding=join(dirname(legacy),'known_hosts')
  const key=join(homedir(),'.ssh','id_ed25519')
  ensure(value('HostKeyAlias')==='littlecase-vps'&&resolve(value('IdentityFile'))===key&&
    resolve(value('UserKnownHostsFile'))===binding&&!field('Port').length,'profile')
  const known=join(root,'ssh-'+hash(host))
  const result={...profile,id:'manual',host,port:22,account:value('User'),auth:'file',key,known}
  validateManual(result)
  const entry=/^littlecase-vps (ssh-ed25519 [A-Za-z0-9+/=]{68})$/.exec(readFileSync(binding,'utf8').trim())
  ensure(entry,'identity')
  const pin=host+' '+entry[1]+'\n'
  if(existsSync(known))ensure(readFileSync(known,'utf8')===pin,'identity')
  else trust(root,{profile:result,pin})
  return result
}

// Windows ssh-keyscan can fail during negotiation even when the system SSH client works.
// Collect the offered public key via KnownHostsCommand, never authorize it or attempt a login.
async function readCandidate(host,port){
  const limits={windowsHide:true,timeout:15000,maxBuffer:65536}
  const helper=fileURLToPath(new URL('./askpass.exe',import.meta.url))
  if(windows&&existsSync(helper)){
    ensure(!/["%\r\n]/.test(helper),'key')
    const flags=['StrictHostKeyChecking=yes','BatchMode=yes','UserKnownHostsFile=none','GlobalKnownHostsFile=none',
      'IdentityAgent=none','PreferredAuthentications=none','HostKeyAlgorithms=ssh-ed25519','ConnectTimeout=10',
      'KnownHostsCommand="'+helper.replaceAll('\\','/')+'" --candidate %I %t %K']
    const args=['-T','-N','-F','none','-p',String(port),...flags.flatMap(x=>['-o',x]),host]
    try{await execute(join(bin,'ssh.exe'),args,limits)}
    catch(error){
      const stderr=String(error.stderr||'')
      const match=/^LC_CANDIDATE ([A-Za-z0-9+/=]{68})\r?$/m.exec(stderr)
      if(error.code===255&&match&&/Host key verification failed/.test(stderr))return match[1]
      throw new SetupFailure('ssh')
    }
    throw new SetupFailure('identity')
  }
  const result=await execute(join(bin,windows?'ssh-keyscan.exe':'ssh-keyscan'),
    ['-T','9','-t','ed25519','-p',String(port),host],limits).catch(()=>{throw new SetupFailure('ssh')})
  const keys=new Set(result.stdout.split(/\r?\n/).flatMap(line=>{
    const found=/^\S+ ssh-ed25519 ([A-Za-z0-9+/=]{68})\s*$/.exec(line)
    return found?[found[1]]:[]
  }))
  ensure(keys.size===1,'identity')
  return [...keys][0]
}

// The first public key is a candidate only. A changed pin is never silently replaced.
export async function prepare(root,request,key){
  if(request.id!=='manual'){
    ensure(profiles().some(p=>p.id===request.id),'profile')
    return {profile:importLegacy(root,{id:request.id})}
  }
  const profile={id:'manual',host:request.host,account:request.account,port:request.port,auth:request.auth}
  validateManual(profile)
  if(profile.auth==='file'){
    ensure(key&&isAbsolute(key),'key')
    profile.key=key
  }
  const {host,port}=profile
  const identifier=port===22?host:'['+host+']:'+port
  profile.known=join(root,'ssh-'+hash(identifier))
  if(existsSync(profile.known))return {profile}
  const value=await readCandidate(host,port)
  const fingerprint='SHA256:'+createHash('sha256').update(Buffer.from(value,'base64')).digest('base64').replace(/=+$/,'')
  return {profile,fingerprint,pin:identifier+' ssh-ed25519 '+value+'\n'}
}

// Store only a user-confirmed host pin, with exclusive creation to prevent replacement.
export function trust(root,candidate){
  ensure(candidate?.pin,'identity')
  mkdirSync(root,{recursive:true,mode:0o700})
  writeFileSync(candidate.profile.known,candidate.pin,{flag:'wx',mode:0o600})
  delete candidate.pin
}

// Local profile contains connection metadata only. The selected private key never leaves OpenSSH.
export function persist(root,profile){
  mkdirSync(root,{recursive:true,mode:0o700})
  const pending=join(root,randomUUID()+'.tmp')
  writeFileSync(pending,JSON.stringify(profile),{mode:0o600,flag:'wx'})
  renameSync(pending,join(root,'admin.json'))
}

// Filter subprocess failures without exposing account names, addresses or paths.
export function failure(stderr){
  if(/host key|identification has changed/i.test(stderr))return 'identity'
  if(/sudo:|not allowed to execute|permission denied.*console/i.test(stderr))return 'privilege'
  if(/permission denied|authentication failed/i.test(stderr))return 'auth'
  if(/python3.*not found/i.test(stderr))return 'os'
  return 'ssh'
}
