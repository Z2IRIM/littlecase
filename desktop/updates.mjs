import {createHash,randomUUID} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync,renameSync,createWriteStream,copyFileSync} from 'node:fs'
import {mkdir,readdir,unlink} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {pipeline} from 'node:stream/promises'
import {newer,verifyRelease} from './update-release.mjs'

const prefix='/api/updates/windows/'
const day=86400000
const run=promisify(execFile)

// Only the installed helper can extract bytes. It checks the same digest under an exclusive writer lock.
export async function installArchive(file,offer,base){
  const helper=fileURLToPath(new URL('./install-update.exe',import.meta.url))
  await run(helper,[file,offer.version,offer.sha256,base],{windowsHide:true,timeout:300000})
  return join(base,offer.version,'LittleCase.exe')
}

// Preserve the optional console entry and the previous version for rollback.
export function switchShortcuts(app,shell,exe,base){
  const cwd=dirname(exe)
  const start=join(app.getPath('appData'),'Microsoft','Windows','Start Menu','Programs','LittleCase.lnk')
  if(!shell.writeShortcutLink(start,'create',{target:exe,cwd,icon:exe,iconIndex:0}))throw new Error()
  const admin=join(app.getPath('desktop'),'LittleCase 服务管理.lnk')
  if(!existsSync(admin))return
  const previous=shell.readShortcutLink(admin)
  if(previous.args==='--manage'&&previous.target.toLowerCase().startsWith(base.toLowerCase()+'\\')&&
    previous.target.toLowerCase().endsWith('\\littlecase.exe')){
    copyFileSync(admin,join(cwd,'previous-management.lnk'))
    if(!shell.writeShortcutLink(admin,'update',{target:exe,cwd,icon:exe,iconIndex:0}))throw new Error()
  }
}

// Keep metadata bounded even when the origin streams an unbounded or compressed response.
async function manifest(request,signal){
  const response=await request(prefix+'stable',{signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])})
  if(response.status!==200){
    await response.body?.cancel()
    if(response.status===404)return null
    throw new Error()
  }
  const chunks=[]
  let size=0
  for await(const part of response.body){
    size+=part.length
    if(size>32768)throw new Error()
    chunks.push(part)
  }
  return verifyRelease(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

// A single main-process job survives panel dismissal. Pairing changes cancel and invalidate old work.
export class WindowsUpdates {
  constructor({root,current,identity,request,notify,install,busy}){
    this.root=root
    this.current=current
    this.identity=identity
    this.request=request
    this.notify=notify
    this.install=install
    this.busy=busy
    this.file=join(root,'check.json')
    this.automatic=true
    this.cleanup=this.prepare()
    this.reset()
  }
  // Remove interrupted downloads only inside this feature's own directory.
  async prepare(){
    try{
      await mkdir(this.root,{recursive:true})
      for(const name of await readdir(this.root)){
        if(/^[a-f0-9-]{36}\.part$/.test(name))await unlink(join(this.root,name)).catch(()=>{})
      }
      return true
    }catch{return false}
  }
  // Never restore another device's offer or treat unsigned local state as an installation grant.
  reset(){
    this.job?.abort()
    this.job=null
    this.discard()
    this.owner=this.identity()
    this.last=0
    this.state={phase:'idle',message:''}
    try{
      const saved=JSON.parse(readFileSync(this.file,'utf8'))
      this.automatic=saved.automatic!==false
      if(!this.owner||this.owner!==saved.owner)return
      const offer=saved.offer&&verifyRelease(saved.offer)
      if(offer&&newer(offer.version,this.current))this.state={phase:'offer',offer,message:''}
      if(Number.isSafeInteger(saved.last))this.last=saved.last
    }catch{/* First run or damaged metadata. */}
  }
  // Only locally verified metadata is retained across launches.
  persist(){
    const temp=join(this.root,randomUUID()+'.part')
    writeFileSync(temp,JSON.stringify({owner:this.owner,last:this.last,automatic:this.automatic,offer:this.state.offer}),{flag:'wx'})
    renameSync(temp,this.file)
  }
  // Revoke local paths immediately. In-flight downloads clean their own partial file.
  discard(){
    if(this.archive)void unlink(this.archive).catch(()=>{})
    this.archive=null
  }
  // Return display data only. File paths and authority remain in the main process.
  snapshot(){
    const {phase,offer,percent,message}=this.state
    return {phase,current:this.current,automatic:this.automatic,percent,message,
      offer:offer&&{version:offer.version,bytes:offer.bytes,notes:offer.notes}}
  }
  // Suppress late events from a cancelled or superseded session.
  update(state){
    this.state=state
    this.notify(this.snapshot())
  }
  // Allow only fixed verbs from the paired, top-level local page.
  async command(op){
    if(this.owner!==this.identity())this.reset()
    if(!this.owner||op==='status')return this.snapshot()
    if(op==='cancel'&&this.state.phase==='downloading')this.job?.abort()
    if(this.job)return this.snapshot()
    if(op==='enable'||op==='disable'){
      this.automatic=op==='enable'
      try{if(!await this.cleanup)throw new Error();this.persist()}
      catch{this.automatic=!this.automatic;this.update({...this.state,message:'无法保存更新设置'})}
      return this.snapshot()
    }
    const age=Date.now()-this.last
    const auto=op==='foreground'
    if(auto&&(!this.automatic||(age>=0&&age<day)||this.archive))return this.snapshot()
    if(op==='check'&&this.archive)return this.snapshot()
    if(!['check','foreground','download','install'].includes(op))return this.snapshot()
    const {offer}=this.state
    const check=auto||op==='check'
    if(!check&&(!offer||(op==='install'?!this.archive:!!this.archive)))return this.snapshot()
    const job=this.job=new AbortController()
    const valid=()=>this.job===job&&this.owner===this.identity()&&!job.signal.aborted
    let message='检查失败，请检查连接或更新签名'
    try{
      if(check){
        this.update({phase:'checking',offer,message:''})
        const found=await manifest(this.request,job.signal)
        if(!valid())return this.snapshot()
        this.discard()
        const next=found&&newer(found.version,this.current)?found:undefined
        this.last=Date.now()
        this.update({phase:next?'offer':found?'latest':'empty',offer:next,message:''})
        if(await this.cleanup)this.persist()
      }else if(op==='download'){
        message='下载中断或校验失败，请重新检查更新'
        this.update({phase:'downloading',offer,percent:0,message:''})
        await this.download(offer,job.signal,valid)
      }else{
        if(this.busy())return {...this.snapshot(),message:'请等待当前传输或管理操作完成'}
        message='无法核实当前更新，请重新检查'
        this.update({phase:'installing',offer,message:''})
        const fresh=await manifest(this.request,job.signal)
        if(!valid())return this.snapshot()
        if(fresh?.signature!==offer.signature){
          this.discard()
          this.update({phase:'idle',message:'可用版本已变更，请重新检查'})
        }else{
          message='安装失败，当前版本已保留'
          await this.install(this.archive,offer,valid)
        }
      }
    }catch(error){
      if(this.job===job){
        if(error.code===2)message='该版本已安装，请从开始菜单打开'
        this.update({phase:this.archive?'ready':offer?'offer':'idle',offer,message:job.signal.aborted?'':message})
      }
    }finally{
      if(this.job===job)this.job=null
      if(this.owner!==this.identity()){this.reset();this.notify(this.snapshot())}
    }
    return this.snapshot()
  }
  // Bound the stream, verify the full digest and retain a random temporary file only on success.
  async download(offer,signal,valid){
    if(!await this.cleanup||!valid())throw new Error()
    const file=join(this.root,randomUUID()+'.part')
    const hash=createHash('sha256')
    let count=0
    try{
      const response=await this.request(prefix+offer.sha256+'.zip',{signal:AbortSignal.any([signal,AbortSignal.timeout(3600000)])})
      if(response.status!==200||Number(response.headers.get('content-length'))!==offer.bytes){
        await response.body?.cancel()
        throw new Error()
      }
      // Report at most once per whole percent, reserving 100% for successful verification.
      const measure=async function*(stream){
        for await(const part of stream){
          count+=part.length
          if(!valid()||count>offer.bytes)throw new Error()
          hash.update(part)
          const percent=Math.min(99,Math.floor(count/offer.bytes*100))
          if(percent!==this.state.percent)this.update({...this.state,percent})
          yield part
        }
      }.bind(this)
      await pipeline(response.body,measure,createWriteStream(file,{flags:'wx'}),{signal})
      if(!valid()||count!==offer.bytes||hash.digest('hex')!==offer.sha256)throw new Error()
      this.archive=file
      this.update({phase:'ready',offer,message:''})
    }finally{
      if(this.archive!==file)await unlink(file).catch(()=>{})
    }
  }
}
