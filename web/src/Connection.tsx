import { useEffect,useState,type FormEvent } from 'react'
import { api,copyText,type Notice,type Session } from './api'
import { Brand } from './marks'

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
      await api('pair',{kind:'web',name:data.get('name'),code:String(data.get('code')).trim()})
      reload()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <main className="connect-page">
    <form className="lc-dialog lc-config" onSubmit={pair}>
      <Brand/>
      <h2>连接收件箱</h2>
      <p className="lc-small">{location.host}</p>
      {reason && <div role="status">{reason}</div>}
      <label>设备名称<input name="name" type="text" placeholder="例如，办公室电脑" maxLength={60} required/></label>
      <label>一次性配对码<input name="code" type="password" autoComplete="one-time-code" maxLength={64} required/></label>
      <p className="lc-small">从已连接设备的“设备管理”或服务管理端获取配对码。</p>
      {error && <p className="lc-error" role="alert">{error}</p>}
      <button className="lc-blue" disabled={busy}>{busy?'正在连接…':'连接'}</button>
    </form>
  </main>
}

// Show each paired device once, irrespective of its number of projects or agent sessions.
export function DeviceList({session,notice}:{session:Session;notice:Notice}) {
  const [invitation,show]=useState<{code:string;until:number}>()
  const [confirm,select]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{
    if (!invitation) return
    const timer=setTimeout(()=>show(undefined),Math.max(0,invitation.until-Date.now()))
    return ()=>clearTimeout(timer)
  },[invitation])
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
      <code>{invitation.code}</code>
      <button className="lc-plain" onClick={()=>copyText(invitation.code,notice)}>复制</button>
    </div>}
    {error && <div className="lc-error" role="alert">{error}</div>}
    <div className="lc-actions"><button disabled={busy} className="lc-blue" onClick={()=>change()}>添加设备</button></div>
  </>
}
