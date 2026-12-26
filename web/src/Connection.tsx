import { useEffect,useRef,useState,type FormEvent } from 'react'
import { api,copyText,type Notice,type Session } from './api'
import { Brand } from './marks'
import { Icon } from './windows/RoomActions'
import { drawInvitation } from './pairingQR'

// The instance origin is fixed by the page URL. Never ask the user to paste a long-term key.
export function Pairing({reload,reason}:{reload:()=>void; reason:string}) {
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  async function pair(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const data=new FormData(event.currentTarget)
    try {
      await api('pair',{kind:'web',name:data.get('name'),code:String(data.get('code')).trim(),
        ...(window.littlecase?{origin:data.get('origin')}:{})})
      reload()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <main className="connect-page">
    <form className="lc-dialog lc-config" onSubmit={pair}>
      <Brand/>
      <h2>连接收件箱</h2>
      {window.littlecase?<label>HTTPS 服务地址<input name="origin" type="text" inputMode="url" required/></label>:
        <p className="lc-small">{location.host}</p>}
      {reason && <div role="status">{reason}</div>}
      <label>设备名称<input name="name" type="text" placeholder="例如，办公室电脑" maxLength={60} required/></label>
      <label>一次性配对码<input name="code" type="password" autoComplete="one-time-code" maxLength={64} required/></label>
      <p className="lc-small">从已连接设备或服务管理端获取配对码。每台设备使用一个新码，5 分钟内有效。</p>
      {error && <p className="lc-error" role="alert">{error}</p>}
      <button className="lc-blue" disabled={busy}>{busy?'正在连接…':'连接'}</button>
    </form>
  </main>
}

// Show each paired device once, irrespective of its number of projects or agent sessions.
export function DeviceList({session,notice,issue=false}:{session:Session;notice:Notice;issue?:boolean}) {
  const compact=!!window.littlecase?.panel
  // Preserve descriptive names for screen readers and mouse users in the icon rail.
  function action(title:string,icon:string){
    return compact?<span title={title} aria-label={title} role="img"><Icon name={icon}/></span>:title
  }
  const issued=useRef(false)
  const [now,setNow]=useState(Date.now)
  const [result,setResult]=useState('')
  const [askCancel,ask]=useState(false)
  const [invitation,show]=useState<{id?:string;code:string;until:number}>()
  const [confirm,select]=useState('')
  const [reminders,setReminders]=useState<boolean>()
  const [origin,setOrigin]=useState('')
  useEffect(()=>{
    window.littlecase?.instance().then(setOrigin)
    window.littlecase?.reminders().then(setReminders)
  },[])
  // Reflect the toggle immediately, then roll back if the local setting could not be saved.
  async function toggleReminders(enabled:boolean) {
    if(!window.littlecase)return
    setBusy(true)
    setReminders(enabled)
    try {setReminders(await window.littlecase.reminders(enabled))}
    catch {setReminders(!enabled);setError('无法保存提醒设置')}
    finally {setBusy(false)}
  }
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{
    if (!invitation) return
    let ended=false
    ask(false)
    const clock=setInterval(()=>setNow(Date.now()),1000)
    const timer=setTimeout(()=>{show(undefined);setResult('配对码已过期。')},Math.max(0,invitation.until-Date.now()))
    const check=setInterval(async()=>{
      if (!invitation.id) return
      try {
        const {pending}=await api<Session>('session')
        if (!ended && pending && !pending.includes(invitation.id)){
          setResult('配对码已使用或已作废，请核对设备列表。')
          show(undefined)
        }
      } catch { /* The expiry timer remains authoritative offline. */ }
    },4000)
    return ()=>{ ended=true;clearTimeout(timer);clearInterval(clock);clearInterval(check) }
  },[invitation])
  useEffect(()=>{
    if(issue&&!issued.current){issued.current=true;void change()}
  },[issue])
  // A pending invitation can be cancelled without invalidating any active device.
  async function cancel(){
    if(!invitation?.id)return
    setBusy(true)
    try{
      await api('invitations/'+invitation.id,undefined,'DELETE')
      show(undefined);setResult('配对码已作废。');setError('')
    }catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }
  // Issue a fresh invitation or revoke the selected device.
  async function change(id?:string) {
    setBusy(true)
    setError('')
    try {
      if (!id) {setResult('');setNow(Date.now());show(await api('invitations',{}))}
      else {
        await api('devices/'+id,undefined,'DELETE')
        select('')
        if (session.id===id) window.dispatchEvent(new Event('device-expired'))
      }
    } catch (e) {setError((e as Error).message)}
    finally {setBusy(false)}
  }
  const left=Math.max(0,Math.ceil(((invitation?.until||now)-now)/1000))
  return <>
    {!issue&&window.littlecase && <>
      <p>{origin}</p>
      {!compact&&<label className="device-row"><input type="checkbox" checked={reminders??false} disabled={busy || reminders===undefined} onChange={e=>
        toggleReminders(e.target.checked)}/> 提醒所有新条目</label>}
    </>}
    {!issue&&session.devices.map(device=><div className="lc-line device-row" key={device.id}>
      <div>{device.name}{session.id===device.id && <div className="lc-small">当前设备</div>}</div>
      {confirm===device.id ? <div className="lc-line">
        {compact&&<span>确认撤销连接？</span>}
        <button onClick={()=>select('')}>{action('取消','x')}</button>
        <button className="lc-error" disabled={busy} onClick={()=>change(device.id)}>{action('确认撤销','ok')}</button>
      </div> : <button className="lc-plain" onClick={()=>select(device.id)}>{action('撤销连接','remove')}</button>}
    </div>)}
    {!issue&&<p>撤销后，该设备及其所有会话需要重新配对。已下载的副本仍保留在设备上。</p>}
    {result&&<p role="status">{result}</p>}
    {busy&&issue&&!invitation&&<p role="status">正在生成配对码…</p>}
    {invitation && <div className="lc-note">
      <h3>一次性配对码 · {Math.floor(left/60)}:{String(left%60).padStart(2,'0')} 后失效</h3>
      <p>{origin||location.origin}</p>
      {(origin||!window.littlecase) && <>
        <canvas className="lc-qr" aria-label="配对二维码" ref={canvas=>{
          if (canvas) drawInvitation(canvas,origin||location.origin,invitation.code)
        }}/>
        <p>在 iPhone 的连接页选择「扫码添加」。请勿分享二维码或配对码。</p>
      </>}
      <code>{invitation.code}</code>
      <button className="lc-plain" onClick={()=>copyText(invitation.code,notice)}>{action('复制','copy')}</button>
      {askCancel?<div role="group" aria-label="确认作废">
        <p>二维码和文字码将同时失效，已配对设备保持连接。</p>
        <div className="setup-actions">
          <button className="lc-plain" disabled={busy} onClick={()=>ask(false)}>{action('取消','x')}</button>
          <button className="lc-outline" disabled={busy} onClick={cancel}>{action('确认作废','ok')}</button>
        </div>
      </div>:<div className="setup-actions">
        {invitation.id&&<button className="lc-plain" disabled={busy} onClick={()=>ask(true)}>{action('作废','remove')}</button>}
        {(origin||!window.littlecase)&&<button className="lc-outline" onClick={()=>copyText(JSON.stringify({littlecase:1,origin:origin||location.origin,code:invitation.code}),notice)}>{action('复制配对信息','clip')}</button>}
      </div>}
    </div>}
    {error && <div className="lc-error" role="alert">{error}</div>}
    {!invitation&&<div className="lc-actions"><button disabled={busy} className="lc-blue" onClick={()=>change()}>{issue?action('重新生成','retry'):action('添加设备','plus')}</button></div>}
  </>
}
