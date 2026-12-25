import { useEffect,useState,type FormEvent } from 'react'
import { api,copyText,type Notice,type Session } from './api'
import { Brand } from './marks'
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
export function DeviceList({session,notice}:{session:Session;notice:Notice}) {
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
    const timer=setTimeout(()=>show(undefined),Math.max(0,invitation.until-Date.now()))
    const check=setInterval(async()=>{
      if (!invitation.id) return
      try {
        const {pending}=await api<Session>('session')
        if (pending && !pending.includes(invitation.id)) show(current=>current===invitation?undefined:current)
      } catch { /* The expiry timer remains authoritative offline. */ }
    },4000)
    return ()=>{ clearTimeout(timer); clearInterval(check) }
  },[invitation])
  // Issue a fresh invitation or revoke the selected device.
  async function change(id?:string) {
    setBusy(true)
    setError('')
    try {
      if (!id) show(await api('invitations',{}))
      else {
        await api('devices/'+id,undefined,'DELETE')
        select('')
        if (session.id===id) window.dispatchEvent(new Event('device-expired'))
      }
    } catch (e) {setError((e as Error).message)}
    finally {setBusy(false)}
  }
  return <>
    {window.littlecase && <>
      <p>{origin}</p>
      <label className="device-row"><input type="checkbox" checked={reminders??false} disabled={busy || reminders===undefined} onChange={e=>
        toggleReminders(e.target.checked)}/> 提醒所有新条目</label>
    </>}
    {session.devices.map(device=><div className="lc-line device-row" key={device.id}>
      <div>{device.name}{session.id===device.id && <div className="lc-small">当前设备</div>}</div>
      {confirm===device.id ? <div className="lc-line">
        <button onClick={()=>select('')}>取消</button>
        <button className="lc-error" disabled={busy} onClick={()=>change(device.id)}>确认撤销</button>
      </div> : <button className="lc-plain" onClick={()=>select(device.id)}>撤销连接</button>}
    </div>)}
    <p>撤销后，该设备及其所有会话需要重新配对。已下载的副本仍保留在设备上。</p>
    {invitation && <div className="lc-note">
      <h3>一次性配对码 · 5 分钟内有效</h3>
      {(origin||!window.littlecase) && <>
        <canvas className="lc-qr" aria-label="配对二维码" ref={canvas=>{
          if (canvas) drawInvitation(canvas,origin||location.origin,invitation.code)
        }}/>
        <p>在 iPhone 的连接页选择「扫码添加」。请勿分享二维码或配对码。</p>
      </>}
      <code>{invitation.code}</code>
      <button className="lc-plain" onClick={()=>copyText(invitation.code,notice)}>复制</button>
    </div>}
    {error && <div className="lc-error" role="alert">{error}</div>}
    <div className="lc-actions"><button disabled={busy} className="lc-blue" onClick={()=>change()}>添加设备</button></div>
  </>
}
