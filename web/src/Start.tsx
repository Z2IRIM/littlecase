import {useEffect,useState,type ReactNode} from 'react'
import {Brand,mark} from './marks'
import {SetupArt} from './SetupArt'
import {ConnectDesktop} from './ConnectDesktop'
import './setup.css'

type Page='welcome'|'help'|'server'|'fingerprint'|'review'|'found'|'done'|'pending'|'join'|'legacy'|'failure'
type Props={info:SetupResult;reason:string;ready:(invite?:boolean)=>void;skip:()=>void;manage:()=>void}
const progress:Record<string,string>={
  inspect:'检查系统、域名与已有服务',runtime:'准备运行环境和固定版本镜像',release:'校验并安装服务端',
  database:'初始化存储与文件规则',start:'启动收件箱服务',certificate:'验证域名和 HTTPS 证书',pair:'正在为本机配对'
}

// Display only reviewed settings or facts returned by the verified host.
function Facts({items}:{items:[string,ReactNode][]}){
  return <dl className="setup-facts">{items.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
}

// Deploy and recover are separate from a normal device's pairing entry.
export function Start({info,reason,ready,skip,manage}:Props){
  const bridge=window.littlecase!
  const profiles=info.profiles||[]
  const [page,show]=useState<Page>(info.legacy?'legacy':reason&&!reason.includes('已断开')?'failure':'welcome')
  const [recover,setRecover]=useState(false)
  const [id,choose]=useState(profiles[0]?.id||'manual')
  const [auth,setAuth]=useState('key')
  const [key,setKey]=useState('')
  const [host,setHost]=useState('')
  const [port,setPort]=useState('22')
  const [account,setAccount]=useState('')
  const [domain,setDomain]=useState('')
  const [draft,setDraft]=useState({hours:'24',mb:'100'})
  const [edit,setEdit]=useState(false)
  const [dns,setDns]=useState(false)
  const [proxy,setProxy]=useState(false)
  const [data,fill]=useState<SetupResult>({ok:true})
  const [error,report]=useState('')
  const [busy,wait]=useState('')
  const [pending,setPending]=useState(info.pending)
  const [admin,setAdmin]=useState(info.admin)
  const manual=id==='manual'
  useEffect(()=>bridge.onSetupProgress(k=>wait(progress[k]||'正在检查服务…')),[bridge])
  // Discard stale messages when switching paths, preserving the form after a failed check.
  function go(next:Page){report('');show(next)}
  function start(existing:boolean){setRecover(existing);go('server')}
  // Mutations require a specific action after review. Resume always reads server state first.
  async function run(op:string){
    if(busy)return
    report('');wait(op==='install'?'正在准备部署…':'正在检查连接…')
    try{
      const r=await bridge.setup({op,id,auth,host:host.trim(),account:account.trim(),port:Number(port),domain,
        mode:recover?'recover':'install',hours:Number(draft.hours),mb:Number(draft.mb),proxy})
      if(!r.ok){
        report(r.error||'操作未完成。')
        if(r.reason==='dns')setDns(true)
        if(op==='install'||r.admin){
          const state=await bridge.setup({op:'info'})
          setPending(state.pending);setAdmin(state.admin);show('failure')
        }else if(op==='trust')show('server')
        return
      }
      if(op==='key'){setKey(r.label||'');return}
      if(op==='migrate'){ready();return}
      fill(r)
      if(r.admin)setAdmin(true)
      if(r.fingerprint)show('fingerprint')
      else if(r.pending){setPending(true);show('pending')}
      else if(op==='install'||op==='attach'){
        setPending(false)
        if(r.offline){show('failure');report('已恢复管理权限。收件箱尚未运行，可以先进入服务管理。')}
        else if(op==='attach')ready()
        else show('done')
      }else if(r.exists)show('found')
      else {setProxy(false);show('review')}
    }catch{report('连接已中断，请先重新检查服务状态。')}
    finally{wait('')}
  }
  // Never leave an authenticated migration screen through the first-install path.
  function back(){
    if(page==='fingerprint'||page==='review'||page==='found')go('server')
    else if(page==='legacy')skip()
    else go('welcome')
  }
  const step=page==='done'?2:page==='review'||page==='found'?1:0
  const labels=recover?['连接 VPS','核对服务','完成']:['连接 VPS','确认部署','开始使用']
  const form=<form className="setup-stack" onSubmit={event=>{event.preventDefault();void run('check')}}>
    <div><h2>{recover?'重新连接管理电脑':'连接你的服务器'}</h2>
    <p>{recover?'通过 SSH 查找已有实例，保留原有内容和授权。':'使用这台电脑上的 SSH 连接，确认部署前只检查服务器。'}</p></div>
    <label>连接方式<select value={id} onChange={e=>choose(e.target.value)}>
      {profiles.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}
      <option value="manual">手动填写服务器信息</option>
    </select></label>
    {manual?<>
      <div className="setup-cols address"><label>服务器地址<input required type="text" autoComplete="off" placeholder="VPS 公网 IP" value={host} onChange={e=>setHost(e.target.value)}/></label>
      <label>SSH 端口<input required type="number" min="1" max="65535" value={port} onChange={e=>setPort(e.target.value)}/></label></div>
      <div className="setup-cols"><label>登录用户<input type="text" autoComplete="off" placeholder="有部署权限的用户" value={account} required onChange={e=>setAccount(e.target.value)}/></label>
      <label>登录凭据<select value={auth} onChange={e=>setAuth(e.target.value)}>
        <option value="key">本机 SSH 密钥</option><option value="file">指定密钥文件</option><option value="password">仅本次使用密码</option></select></label></div>
      {auth==='file'&&<button type="button" className="lc-outline" onClick={()=>run('key')}>{mark('key')}{key||'选择本机私钥'}</button>}
      {auth==='password'&&<p>在系统提示中输入密码。密码不会保存，新建 SSH 连接时需再次输入。</p>}
    </>:<div className="setup-note">{mark('lock')} 使用已保存的 SSH 配置和本机信任记录。</div>}
    {!recover&&<>
      <label>服务端域名<input required type="text" value={domain} autoCapitalize="none" spellCheck={false} placeholder="inbox.example.com" onChange={e=>setDomain(e.target.value)}/></label>
      <div className="lc-line"><small>供客户端连接，自动配置 HTTPS。</small>
      <button type="button" className="lc-plain" onClick={()=>setDns(!dns)}>{dns?'收起说明':'怎么设置域名'}</button></div>
      {dns&&<div className="setup-note">在域名服务商处，为 {domain||'收件箱子域名'} 添加 A 记录，指向 {manual&&host?host:'这台 VPS 的公网 IPv4 地址'}。若有 AAAA 记录，也要指向本机。保存后返回这里重新检查。</div>}
    </>}
    <div className="setup-actions"><button type="button" className="lc-plain" onClick={back}>返回</button>
      <button type="submit" className="lc-blue" disabled={manual&&auth==='file'&&!key}>{mark('arrow')}{recover?'查找已有服务':'检查服务器'}</button></div>
  </form>
  const settings=<div className="setup-stack">
    <div className="lc-line"><strong>文件规则</strong><button className="lc-plain" onClick={()=>setEdit(!edit)}>{edit?'收起':'调整'}</button></div>
    {edit?<div className="setup-cols"><label>保留时长（小时）<input type="number" min="1" value={draft.hours} onChange={e=>setDraft({...draft,hours:e.target.value})}/></label>
      <label>单文件上限（MB）<input type="number" min="1" value={draft.mb} onChange={e=>setDraft({...draft,mb:e.target.value})}/></label></div>:
      <p>原件保留 {draft.hours} 小时，单文件最多 {draft.mb} MB。到期删除原件。</p>}
  </div>
  const home=<div className="setup-welcome">
    <SetupArt/><h1>设置你的私人收件箱</h1>
    <p>在自己的服务器上存放文件和文字，用电脑和手机随时取用。</p>
    {pending&&<button className="lc-blue" onClick={()=>run('resume')}>继续上次部署</button>}
    <div className="setup-choices">
      <button onClick={()=>start(false)}><span>{mark('server')}</span><strong>部署到我的 VPS</strong><p>第一次使用，让 LittleCase 配好服务。</p>{mark('arrow')}</button>
      <button onClick={()=>go('join')}><span>{mark('devices')}</span><strong>连接已有收件箱</strong><p>已有服务，用配对信息添加这台电脑。</p>{mark('arrow')}</button>
    </div>
    <button className="lc-plain" onClick={()=>start(true)}>{mark('key')}换了电脑？找回服务管理权限</button>
  </div>
  return <main className="lc-setup">
    <header className="lc-head"><Brand/>
      {admin&&<button className="lc-plain" disabled={!!busy} onClick={manage}>{mark('server')}服务管理</button>}
      {page==='welcome'?<button className="lc-plain" onClick={()=>go('help')}>{mark('question')}需要准备什么</button>:
       !busy&&page!=='done'&&page!=='legacy'&&<button className="lc-plain" onClick={back}>{mark('back')}返回</button>}
    </header>
    <section className={'setup-sheet'+(page==='welcome'?' full':'')}>
     {busy?<div role="status" className="setup-stack setup-center"><h2>{busy}</h2><progress/><p>请保持窗口开启。中断后先重新检查状态。</p></div>:<>
      {['review','done','server','found','fingerprint'].includes(page)&&<div className="setup-steps">{labels.map((label,i)=><span key={label} data-current={i===step}><b>{i<step?'✓':i+1}</b>{label}</span>)}</div>}
      {page==='welcome'&&home}
      {page==='server'&&form}
      {page==='join'&&<ConnectDesktop ready={()=>ready()} recover={()=>start(true)}/>}
      {page==='help'&&<div className="setup-stack"><h2>开始前要准备什么</h2>
        <Facts items={[['服务器','独立 Linux VPS，建议 Ubuntu 24.04'],['登录','SSH 密钥或密码，root 或免交互 sudo'],['域名','一条指向 VPS 的 DNS 记录'],['HTTPS','80 和 443 空闲，或已有反向代理']]}/>
        <p>已有收件箱时只需一个新配对码。普通设备无需 SSH 权限。</p><button className="lc-blue" onClick={()=>start(false)}>开始部署</button></div>}
      {page==='fingerprint'&&<div className="setup-stack"><h2>确认服务器身份</h2>
        <p>首次连接请通过 VPS 控制台独立核对 ED25519 指纹。指纹不一致请取消。</p>
        <Facts items={[['主机',host],['指纹',<code>{data.fingerprint}</code>]]}/>
        <div className="setup-actions"><button className="lc-outline" onClick={back}>取消</button><button className="lc-blue" onClick={()=>run('trust')}>指纹一致，继续</button></div></div>}
      {page==='review'&&<div className="setup-stack">
        <h2>{data.ports?'这台服务器上已有网站':'确认这次部署'}</h2>
        <Facts items={[['服务器与权限',data.os],['可用空间',((data.free||0)/1e9).toFixed(1)+' GB'],['域名解析',data.origin],['HTTPS 入口',data.ports?'已有服务占用':'80 和 443 端口可用']]}/>
        {data.ports?<><div className="setup-note">保留原网站。部署后需在已有反代中为这个域名单独配置转发，保留 Host、信任本机上游证书并关闭事件流缓冲。</div>
          <label className="setup-check"><input type="checkbox" checked={proxy} onChange={e=>setProxy(e.target.checked)}/>接入已有反向代理</label></>:
          <div className="setup-note">安装服务端和 Caddy，自动申请 HTTPS 证书。公网仅开放客户端接口，管理操作在 VPS 内执行。</div>}
        {!!data.packages?.length&&<p>将从系统软件源安装 {data.packages.join('、')}。</p>}
        {settings}
        <div className="setup-actions"><button className="lc-outline" onClick={back}>上一步</button>
          <button className="lc-blue" disabled={!!(data.ports&&!proxy)||![draft.hours,draft.mb].every(x=>Number.isSafeInteger(+x)&&+x>0)} onClick={()=>run('install')}>{mark('server')}确认并部署</button></div>
      </div>}
      {page==='pending'&&<div className="setup-stack">
        <h2>{data.proxy?'等待已有代理就绪':'等待部署完成'}</h2><p>已保留上次进度。继续时会检查已有内容，不会重新建库。</p>
        <Facts items={[['服务地址',data.origin],['文件规则',data.hours+' 小时 · '+data.mb+' MB']]}/>
        {data.proxy?<div className="setup-note">转发至 https://127.0.0.1:18443，信任 VPS 本机 /opt/littlecase/tls/upstream.crt，保留 Host 和事件流。请勿关闭证书验证。</div>:
          <p>请检查域名解析、入站端口和证书状态后继续。</p>}
        <div className="setup-actions"><button className="lc-plain" onClick={()=>go('welcome')}>稍后继续</button>
          <button className="lc-blue" onClick={()=>run('install')}>检查并继续</button></div>
      </div>}
      {page==='found'&&<div className="setup-stack"><h2>发现已有的 LittleCase</h2>
       <Facts items={[['已有服务',data.origin],['服务端版本',data.installed]]}/>
       <p>保留原有内容与授权。通过 SSH 验证管理权限后，将为本机配对。</p>
       <div className="setup-actions"><button className="lc-outline" onClick={()=>go('join')}>仅用配对码连接</button>
       <button className="lc-blue" onClick={()=>run('attach')}>连接并启用管理</button></div></div>}
      {page==='legacy'&&<div className="setup-stack"><h2>在一个窗口里继续使用</h2>
        <p>检测到已配对的收件箱和旧版管理配置。验证后从「设置」进入服务管理。</p>
        <Facts items={[['本机收件箱',info.origin],['服务管理','本机已保存的 SSH 连接']]}/>
        <p>仅在实例与本机授权一致时导入。保留原配置、程序和全部数据。</p>
        <div className="setup-actions"><button className="lc-plain" onClick={skip}>暂不导入</button><button className="lc-blue" onClick={()=>run('migrate')}>验证并继续</button></div></div>}
      {page==='done'&&<div className="setup-stack setup-center"><i>{mark('check')}</i><h2>收件箱已就绪</h2><p>这台电脑已配对，也可以管理服务。</p>
        <Facts items={[['服务端地址',data.origin],['文件规则',data.policy?.hours+' 小时 · '+data.policy?.mb+' MB']]}/>
        <div className="setup-actions"><button className="lc-outline" onClick={()=>ready()}>直接进入收件箱</button><button className="lc-blue" onClick={()=>ready(true)}>添加我的手机</button></div></div>}
      {page==='failure'&&<div className="setup-stack"><h2>收件箱暂时不可用</h2><p>{reason||'请先核对部署和连接状态。'}</p>
        {pending&&<button className="lc-blue" onClick={()=>run('resume')}>检查上次部署</button>}
        {admin&&<button className="lc-outline" onClick={manage}>进入服务管理</button>}
        <button className="lc-outline" onClick={()=>ready()}>重新连接</button></div>}
      {reason&&page==='welcome'&&<p role="status">{reason}</p>}
      {error&&<div className="setup-error" role="alert">{error}</div>}
     </>}
    </section>
  </main>
}
