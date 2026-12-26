import {createInterface} from 'node:readline'
import {createWriteStream,readFileSync} from 'node:fs'
import {rename,unlink} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {join,basename} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {Setup,safeError} from '../setup.mjs'
import {instance,deviceId,trustSystem,fetchOwner,downloadFile,uuid} from '../transport.mjs'
import {WindowsUpdates,installArchive} from '../updates.mjs'
import {meter} from '../transfer-stream.mjs'
import {listen} from './stream.mjs'

const operations=new Set(['status','issue','cancel','revoke','reset','policy','cleanup','start','restart','check','upgrade','bind'])
const keys=new Set(['op','id','version','hours','mb','filter','result','page'])
const profile=join(process.env.APPDATA,'LittleCase')
const manifest=JSON.parse(readFileSync(new URL('../../package.json',import.meta.url)))
const pending=new Map()
let serial=0,changing=false,managing=false,installing=false
const send=message=>process.stdout.write(JSON.stringify(message)+'\n')
const event=(topic,value)=>send({topic,value})

// These private requests run over redirected process handles. They are never accepted over HTTP.
function native(task,value){
  const id=++serial
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject})
    send({task,id,value})
  })
}

trustSystem(join(profile,'inbox-cache-v1'))
// Collapse simultaneous stream changes into a single wake-up. Only the visible inbox
// requests a snapshot, and no file information travels in the notification.
let rateNotice
meter.onChange=()=>{
  if(rateNotice)return
  rateNotice=setTimeout(()=>{
    rateNotice=undefined
    event('rates-changed',true)
  },60)
}
const setup=new Setup({
  userData:profile,progress:step=>event('setup-progress',step),
  chooseKey:()=>native('choose-key'),readText:()=>native('read-invite')
})
const busy=()=>setup.busy||changing||meter.snapshot().jobs.length>0
const updates=new WindowsUpdates({
  root:join(profile,'windows-updates'),current:manifest.version,request:fetchOwner,busy,
  identity:()=>instance()&&createHash('sha256').update(JSON.stringify([instance(),deviceId()])).digest('hex'),
  notify:value=>event('release-state',value),
  // The signed manifest selects a version. Only the bundled helper may unpack its archive.
  async install(file,offer,valid){
    installing=true
    try{
      const base=join(process.env.LOCALAPPDATA,'Programs','LittleCase')
      await installArchive(file,offer,base)
      if(!valid()||busy())throw new Error()
      await native('switch-version',offer.version)
      updates.discard()
      event('restart',offer.version)
    }finally{installing=false}
  }
})

// Save only to a native picker result and commit the temporary file after a full download.
async function save(id,name){
  if(typeof id!=='string'||!uuid.test(id)||typeof name!=='string'||name!==basename(name)||
    /[\\/:*?"<>|\0]/.test(name)||name.length>255)return 'invalid'
  const path=await native('save-path',name)
  if(!path)return 'cancelled'
  const tmp=path+'.'+randomUUID()+'.part'
  let created=false
  try{
    const response=await downloadFile(id,'/api/files/'+id+'/content')
    if(!response.ok||!response.body)return 'unavailable'
    const out=createWriteStream(tmp,{flags:'wx',mode:0o600})
    out.once('open',()=>{created=true})
    await pipeline(response.body,out)
    if(out.bytesWritten!==Number(response.headers.get('content-length')))throw new Error()
    await rename(tmp,path)
    return 'saved'
  }catch{
    if(created)await unlink(tmp).catch(()=>{})
    return 'failed'
  }
}

// Allow management commands only from the separate console controller after an SSH profile check.
async function manage(q){
  if(!managing||!setup.available()||changing||!q||!operations.has(q.op)||Object.keys(q).some(k=>!keys.has(k)))return null
  const write=q.op!=='status'
  if(write)changing=true
  try{
    if(q.op==='upgrade')return await setup.upgrade(step=>event('upgrade-progress',step))
    if(q.op==='bind')return await setup.bind()
    return await setup.call(q)
  }catch(error){return safeError(error)}
  finally{if(write)changing=false}
}

// Explicit verbs keep private paths, host keys and owner grants out of the web document.
async function dispatch(op,args){
  const [value,extra]=args
  switch(op){
    case 'instance':return instance()
    case 'rates':return meter.snapshot()
    case 'release':return updates.command(value)
    case 'setup':if(!managing||value?.op==='info')return setup.task(value);break
    case 'save':return save(value,extra)
    case 'management':return managing=setup.available()&&!setup.busy
    case 'manage':return manage(value)
    case 'exit-management':
      if(changing||setup.busy)return false
      managing=false
      setup.close()
      return true
    case 'copy-grant':
      if(!managing||!setup.available()||typeof value!=='string'||!/^[a-f0-9]{32}$/.test(value))return false
      return native('copy-grant',extra?JSON.stringify({littlecase:1,origin:setup.profile.origin,code:value}):value)
    case 'can-close':return !setup.busy&&!changing&&!installing
  }
  throw new Error()
}

// Bind each reply to its unique request. Do not serialize exceptions or raw SSH diagnostics.
async function receive(line){
  const message=JSON.parse(line)
  if(message.answer){
    const job=pending.get(message.answer)
    pending.delete(message.answer)
    if(message.failed)job?.reject(new Error())
    else job?.resolve(message.value)
    return
  }
  const {id,op,args}=message
  try{send({id,result:await dispatch(op,args)??null})}
  catch{send({id,failed:true})}
}

const input=createInterface({input:process.stdin,crlfDelay:Infinity})
input.on('line',line=>{void receive(line).catch(()=>process.exit(1))})
input.on('close',()=>{
  setup.close()
  updates.reset()
  process.exit(0)
})
send({ready:await listen()})
