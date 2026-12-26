import {dialog,clipboard,app} from 'electron'
import {readFileSync,writeFileSync,renameSync,unlinkSync,mkdirSync} from 'node:fs'
import {join,basename} from 'node:path'
import {randomUUID} from 'node:crypto'
import {lookup} from 'node:dns/promises'
import {address} from '../plugin/vault.mjs'
import {deviceId,instance,fetchOwner,pairHere,connectionMessage} from './transport.mjs'
import {prepare,profiles,persist,trust,ensure,SetupFailure,importLegacy} from './ssh.mjs'
import {ConsoleChannel,provision,version} from './channel.mjs'

const errors={
  invalid:'请核对服务器地址、端口、用户和文件规则。',domain:'请填写完整的服务端域名，不含路径。',
  identity:'服务器身份无法核实或指纹已变化。请先在 VPS 控制台核对主机密钥，勿直接绕过检查。',
  key:'请重新选择本机密钥文件或更换认证方式。',auth:'SSH 登录失败，请检查登录用户和凭据。',
  privilege:'缺少管理权限。请使用有部署权限的 SSH 连接，支持 root 或免交互 sudo。',
  ssh:'无法建立 SSH 连接，请核对主机、网络和本机 OpenSSH。',profile:'没有找到已保存的 SSH 连接。',
  dns:'域名解析尚未指向这台 VPS。请检查 A 和 AAAA 记录，生效后重新检查。',
  different:'当前管理连接指向其他实例，已停止操作。',missing:'未发现 LittleCase，请核对目标服务器或选择首次部署。',
  layout:'发现不兼容的服务目录、容器或账号。为保护原有数据，已停止操作。',
  changed:'服务器状态发生变化，请重新检查。',os:'需要带 Python 3.9 以上、OpenSSL 和 systemd 的 x64 或 ARM64 Linux。',
  runtime:'请检查 Docker 与 Compose v2。自动安装缺少的组件需要受支持的 Ubuntu 软件源。',
  space:'可用空间不足，首次部署需要至少 2 GB。',upstream:'本机上游端口 18443 已被占用。请核对已有服务。',
  ports:'80 或 443 端口正被占用，原有网站不会被停止。',busy:'服务正在处理其他操作，请稍后复核。',
  policy:'请使用有效的正整数小时数和单文件 MB 上限。',health:'服务健康检查未通过，请从服务管理查看运行状态。',
  backup:'升级前的备份没有通过校验，原版本继续保留。',browsers:'存在有效的网页授权，暂不切换到仅 API 模式。',
  'rolled-back':'新版检查失败，已自动切回原程序并通过运行检查。','rollback-failed':'回退后仍未通过检查，请保留现场并检查 VPS。',
  timeout:'等待超时，请重新检查实例状态。不会自动重复提交。',paste:'剪贴板没有完整配对信息。请在发码端选择「复制配对信息」。',
  incomplete:'操作未完成，请重新检查服务器。已创建的数据不会被覆盖。'
}

// Convert strictly local error codes to UI messages.
export function safeError(error){
  const reason=error instanceof SetupFailure&&Object.hasOwn(errors,error.message)?error.message:'incomplete'
  return {ok:false,reason,error:errors[reason]}
}

// Read only structured local setup metadata. No SSH password, private key or grant is serialized.
function metadata(file){
  try{
    const v=JSON.parse(readFileSync(file,'utf8'))
    if(!v?.id||address(v.origin)!==v.origin)return null
    return v
  }catch{return null}
}

// Check reachability using an anonymous HTTPS request on the same path as the native client.
async function diagnose(value){
  let origin
  try{origin=address(value)}catch{throw new SetupFailure('domain')}
  const host=new URL(origin).hostname
  try{
    const ips=await lookup(host.replace(/^\[|\]$/g,''),{all:true})
    const fake=ips.some(x=>/^198\.(18|19)\./.test(x.address))
    const res=await fetch(origin+'/api/session',{redirect:'error',signal:AbortSignal.timeout(12000)})
    const valid=res.status===401&&res.headers.get('content-type')?.includes('application/json')
    await res.body?.cancel()
    return valid?{ok:true,fake}:{ok:false,error:'HTTPS 已连接，未找到预期的 LittleCase 接口。'}
  }catch(e){return {ok:false,error:connectionMessage(e)}}
}

// Parse only the exact invitation format; do not expose unrelated clipboard content.
async function paste(){
  try {
    const raw=await clipboard.readText()
    ensure(raw.length<1024)
    const value=JSON.parse(raw)
    ensure(value.littlecase===1&&typeof value.origin==='string'&&typeof value.code==='string'&&/^[a-f0-9]{32}$/i.test(value.code))
    return {ok:true,origin:address(value.origin),code:value.code}
  }catch{throw new SetupFailure('paste')}
}

// Manage a single verified VPS per desktop, independent of ordinary inbox authentication.
export class Setup {
  constructor(window){
    this.window=window
    this.importCandidate=!!instance()
    this.root=join(app.getPath('userData'),'management')
    this.pending=join(this.root,'pending.json')
    this.profile=metadata(join(this.root,'admin.json'))
    this.deferred=metadata(this.pending)
    this.key=''
    this.busy=false
  }

  // A paired desktop never gains management rights by presenting an inbox grant.
  available(){
    return !!this.profile&&(!instance()||instance()===this.profile.origin)
  }
  info(){
    const list=profiles()
    return {ok:true,profiles:list,admin:this.available(),origin:instance()||this.profile?.origin||'',
      legacy:this.importCandidate&&!this.profile&&!!instance()&&list.some(p=>p.id==='legacy'),
      pending:!!this.deferred,serviceVersion:version,managed:this.profile?.origin===instance()}
  }
  // Forward only a fixed stage identifier, with no server diagnostics.
  progress=step=>{
    if(!this.window.isDestroyed())this.window.webContents.send('setup-progress',step)
  }
  close(){this.channel?.close();this.channel=null}
  // Keep SSH independent of the availability of the public API.
  async call(request){
    ensure(this.available(),'different')
    this.channel??=new ConsoleChannel(this.profile)
    const result=await this.channel.call(request)
    if(request.op==='status'&&result.ok){
      result.version=result.version||this.profile.version
      result.availableVersion=version
      result.paired=!!deviceId()&&result.people.some(d=>d.id===deviceId()&&!d.state&&d.lease>result.checked)
    }
    return result
  }
  // Pair locally without exposing the one-time code to the renderer or the clipboard.
  async bind(){
    const status=await this.call({op:'status'})
    ensure(status.ok&&status.https&&status.integrity,'health')
    if(status.paired)return {ok:true,existing:true}
    const check=await diagnose(this.profile.origin)
    if(!check.ok)return check
    const {grant}=await this.call({op:'issue'})
    ensure(grant?.code,'health')
    try{
      await pairHere(this.profile.origin,process.platform==='darwin'?'我的 Mac':'Windows 电脑',grant.code)
    }catch(e){
      await this.call({op:'cancel',id:grant.id}).catch(()=>{})
      return {ok:false,reason:'bind',error:connectionMessage(e)}
    }
    return {ok:true}
  }
  // Commit local administration only after SSH and the returned instance origin both match.
  async attach(profile,bind=true){
    ensure(!instance()||instance()===profile.origin,'different')
    const channel=new ConsoleChannel(profile)
    let status
    try {
      status=await channel.call({op:'status'})
      ensure(status.ok&&status.integrity,'health')
      if(instance()&&deviceId())ensure(status.people.some(d=>d.id===deviceId()),'different')
      persist(this.root,profile)
    }catch(e){channel.close();throw e}
    this.close()
    this.channel=channel
    this.profile=profile
    this.deferred=null
    try{unlinkSync(this.pending)}catch{}
    if(bind&&status.https){
      this.progress('pair')
      const result=await this.bind()
      if(!result.ok)return {...result,admin:true}
    }
    return {...this.info(),offline:!status.https,policy:status.policy}
  }
  // Discover an existing instance before allowing any installation, including after a lost result.
  async inspect(){
    const {profile,query}=this.candidate
    ensure(!this.candidate.pin,'identity')
    this.progress('inspect')
    const data=await provision(profile,{op:'probe',...query,host:profile.host})
    ensure(address(data.origin)===data.origin&&(!instance()||instance()===data.origin),'different')
    this.plan={profile:{...profile,origin:data.origin,version:data.installed||version},data}
    return data
  }
  // Keep enough information for explicit recovery after a certificate delay or SSH loss.
  async install(input){
    ensure(this.plan&&!instance(),'changed')
    const {profile,data}=this.plan
    ensure(!data.exists,'changed')
    const op=data.pending?'resume':'install'
    const domain=new URL(profile.origin).hostname
    const args={op,domain,origin:profile.origin,host:profile.host,hours:input.hours,mb:input.mb,proxy:input.proxy===true}
    if(!data.pending)ensure((!data.ports||args.proxy)&&Number.isSafeInteger(args.hours)&&Number.isSafeInteger(args.mb))
    this.deferred={...profile,domain}
    mkdirSync(this.root,{recursive:true,mode:0o700})
    const temp=join(this.root,randomUUID()+'.tmp')
    writeFileSync(temp,JSON.stringify(this.deferred),{flag:'wx',mode:0o600})
    renameSync(temp,this.pending)
    this.plan=null
    const result=await provision(profile,args,this.progress)
    if(result.pending){this.plan={profile,data:result};return result}
    return this.attach(profile)
  }
  // Only a matching, older, managed version can be updated with this shipped bundle.
  async upgrade(progress){
    const before=await this.call({op:'status'})
    ensure(before.ok&&['0.2.0','0.3.0','0.4.0','0.5.0','0.6.0','0.7.0'].includes(before.version)&&before.version!==version,'changed')
    this.close()
    await provision(this.profile,{op:'upgrade',before:before.version,origin:this.profile.origin},progress)
    this.profile.version=version
    persist(this.root,this.profile)
    return {ok:true}
  }
  // Only the main process retains the selected key path, host key and pending deployment plan.
  async task(input){
    if(input?.op==='info')return this.info()
    if(this.busy)return safeError(new SetupFailure('busy'))
    this.busy=true
    try{
      switch(input?.op){
        case 'paste':return await paste()
        case 'diagnose':return await diagnose(input.origin)
        case 'key':{
          const result=await dialog.showOpenDialog(this.window,{title:'选择 SSH 私钥',properties:['openFile']})
          if(!result.canceled)this.key=result.filePaths[0]
          return {ok:true,label:basename(this.key)}
        }
        case 'check':{
          this.plan=null
          const candidate=await prepare(this.root,input,this.key)
          const domain=String(input.domain||'').trim().toLowerCase().replace(/^https:\/\//,'').replace(/\/$/,'')
          this.candidate={...candidate,query:{domain,mode:input.mode==='recover'?'recover':'install'}}
          if(candidate.pin)return {ok:true,fingerprint:candidate.fingerprint}
          return await this.inspect()
        }
        case 'trust':trust(this.root,this.candidate);return await this.inspect()
        case 'resume':{
          ensure(this.deferred)
          this.candidate={profile:this.deferred,query:{domain:this.deferred.domain,mode:'install'}}
          return await this.inspect()
        }
        case 'attach':
          ensure(this.plan?.data.exists)
          return await this.attach(this.plan.profile)
        case 'migrate':{
          ensure(this.info().legacy,'profile')
          const profile=importLegacy(this.root,{id:'legacy',origin:instance()})
          const probe=await provision(profile,{op:'probe',mode:'recover'})
          ensure(probe.exists&&probe.origin===profile.origin,'different')
          return await this.attach({...profile,version:probe.installed},false)
        }
        case 'install':return await this.install(input)
        default:throw new SetupFailure('invalid')
      }
    }catch(e){return safeError(e)}
    finally{this.busy=false}
  }
}
