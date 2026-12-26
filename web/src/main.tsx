import { useState,useEffect,useCallback,useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { api,type Session } from './api'
import { Brand,mark } from './marks'
import { Pairing } from './Connection'
import { Start } from './Start'
import { Compose,type Panel } from './Compose'
import { Timeline,useTimeline } from './Timeline'
import { Transfers } from './Transfers'
import { Detail } from './Detail'
import type { Drafts } from './Interaction'
import './inbox.css'
import './app.css'
import { WindowsRoom,WindowsTitle } from './windows/WindowsRoom'

// Unmount the complete private UI as soon as any request reports revocation.
function App() {
  const [desktop,setDesktop]=useState<SetupResult>()
  const [skipped,skip]=useState(false)
  const [invite,add]=useState(false)
  const [session,set]=useState<Session>()
  const [reason,explain]=useState('')
  const [busy,loading]=useState(true)
  const [online,connect]=useState(false)
  const [live,setLive]=useState(true)
  const resume=useRef<(()=>void)|null>(null)
  const [refreshNo,bump]=useState(0)
  const serial=useRef(0)
  const refresh=useCallback(async()=>{
    const id=++serial.current
    try {
      const current=await api<Session>('session')
      if(id!==serial.current)return
      set(current)
      connect(true)
      explain('')
      bump(v=>v+1)
    } catch(e) {
      if(id!==serial.current)return
      explain((e as Error).message)
      connect(false)
    } finally {loading(false)}
  },[])
  // Manual and OS reconnects should not have to wait out the current retry delay.
  const reconnect=useCallback(()=>{
    resume.current?.()
    void refresh()
  },[refresh])
  // Re-read roles after pairing, migration or returning from the private management renderer.
  const updateDesktop=useCallback(async()=>{
    if(window.littlecase)setDesktop(await window.littlecase.setup({op:'info'}))
  },[])
  useEffect(()=>{
    void updateDesktop()
    return window.littlecase?.onManagementClose(()=>{void updateDesktop();void refresh()})
  },[refresh,updateDesktop])
  useEffect(()=>{void updateDesktop()},[session?.id,updateDesktop])
  // Keep an existing paired session while attaching SSH management for the same instance.
  async function ready(showInvite=false){
    add(showInvite)
    await updateDesktop()
    await refresh()
  }
  function manage(){void window.littlecase?.management()}
  useEffect(()=>{
    // Invalidate delayed refreshes when the server rejects the device.
    function expired(){
      serial.current++
      set(undefined)
      explain(session?'此设备已断开，请重新配对。':'')
      loading(false)
    }
    window.addEventListener('device-expired',expired)
    return ()=>window.removeEventListener('device-expired',expired)
  },[session?.id])
  useEffect(()=>{
    refresh()
    window.addEventListener('online',reconnect)
    window.addEventListener('pageshow',reconnect)
    return ()=>{
      window.removeEventListener('online',reconnect)
      window.removeEventListener('pageshow',reconnect)
    }
  },[refresh,reconnect])
  useEffect(()=>{
    if(!session)return
    let cursor=session.revision
    let source:EventSource|undefined
    let retry:number|undefined
    let delay=3000

    // Keep one live subscription per device. A 503 can close EventSource permanently.
    function subscribe(){
      if(source)return
      window.clearTimeout(retry)
      const feed=new EventSource('/api/events?after='+cursor)
      source=feed
      feed.onopen=()=>{
        if(source!==feed)return
        delay=3000
        setLive(true)
        void refresh()
      }
      feed.onmessage=event=>{
        if(source!==feed)return
        const data=JSON.parse(event.data)
        // A parallel session refresh can see newer data before the alerts are delivered.
        cursor=data.revision
        if(window.littlecase){
          for(const change of data.changes)if(change.action==='create')window.littlecase.notify(change.item)
        }
        void refresh()
      }
      feed.onerror=()=>{
        if(source!==feed)return
        feed.close()
        source=undefined
        setLive(false)
        retry=window.setTimeout(subscribe,delay)
        delay=Math.min(delay*2,30000)
        void refresh()
      }
    }
    resume.current=subscribe
    subscribe()
    const timer=setInterval(refresh,60000)
    // A suspended tab may have missed both an online event and a scheduled reconnect.
    function wake(){if(!document.hidden)reconnect()}
    document.addEventListener('visibilitychange',wake)
    return ()=>{
      resume.current=null
      window.clearTimeout(retry)
      source?.close()
      source=undefined
      clearInterval(timer)
      document.removeEventListener('visibilitychange',wake)
    }
  },[session?.id,refresh,reconnect])
  const paired=!!(session&&desktop&&(!desktop.legacy||skipped))
  useEffect(()=>{
    if(!busy&&desktop&&!paired)void window.littlecase?.panel?.('setup')
  },[busy,!!desktop,paired])
  if(!session && busy || window.littlecase&&!desktop) return <main className="connect-page"><Brand/></main>
  if(window.littlecase&&desktop&&(!session||desktop.legacy&&!skipped))
    return <Start key={session?.id||'new'} info={desktop} reason={reason} ready={ready} skip={()=>skip(true)} manage={manage}/>
  if(!session && reason && !reason.includes('已断开')) return <main className="connect-page">
    <section className="lc-dialog lc-config"><Brand/><p role="alert">{reason}</p>
      <button className="lc-blue" onClick={refresh}>重新连接</button></section>
  </main>
  if(!session) return <Pairing reload={refresh} reason={reason}/>
  if(window.littlecase?.panel&&desktop)return <WindowsRoom key={session.id} session={session} online={online&&live}
    refresh={reconnect} revision={refreshNo} desktop={desktop} invite={invite} manage={manage} migrate={()=>skip(false)}/>
  return <Inbox key={session.id} session={session} online={online && live} refresh={reconnect} revision={refreshNo}
    desktop={desktop} invite={invite} manage={manage} migrate={()=>skip(false)}/>
}

// Preserve composition drafts, selected detail and searches on background refresh.
function Inbox({session,online,refresh,revision,desktop,invite,manage,migrate}:{
  session:Session;online:boolean;refresh:()=>void;revision:number
  desktop?:SetupResult;invite:boolean;manage:()=>void;migrate:()=>void
}) {
  const [panel,open]=useState<Panel|undefined>(invite?'invite':undefined)
  const [draft,edit]=useState('')
  const [message,notice]=useState('')
  const [drafts]=useState<Drafts>(()=>new Map())
  const model=useTimeline(revision)
  const write=useCallback((text?:string)=>{
    if(text)edit(old=>old+text)
    open('text')
  },[])
  useEffect(()=>{
    if(!message)return
    const timer=setTimeout(()=>notice(''),3200)
    return ()=>clearTimeout(timer)
  },[message])
  return <div className="lc-app">
    <header className="lc-head">
      <Brand/>
      <button className="lc-connect" data-offline={!online} aria-label="设备管理" onClick={()=>open('devices')}>
        <b/><span className="status-label">{online?'已连接':'正在重连'}</span><span className="compact-device">{mark('devices')}</span>
      </button>
      <button className={'lc-plain'+(desktop?' desktop-rule':'')} onClick={()=>open('rules')}>{mark('settings')}文件设置</button>
      {desktop&&<button className="lc-plain" onClick={()=>open('settings')}>{mark('gear')}设置</button>}
    </header>
    {!online && <div role="status" className="offline">连接中断，内容可能已更新。<button onClick={refresh}>重新连接</button></div>}
    <main className="lc-body" data-open={model.open}>
      <aside className="lc-side" aria-label="收件箱列表" ref={model.side}>
        <div className="lc-line"><h2>收件箱</h2>
          {desktop&&<button className="lc-plain" onClick={()=>open('invite')}>{mark('plus')}添加设备</button>}</div>
        <Transfers policy={session.policy} write={write} done={refresh} active={!panel}/>
        <Timeline model={model}/>
      </aside>
      <section className="lc-view" aria-label="条目详情" ref={model.view}>
        <button className="lc-back" onClick={model.back}>{mark('back')}收件箱</button>
        {model.item?<Detail item={model.item} key={model.item.id} notice={notice} drafts={drafts} reload={model.reload}/>:
          <div className="lc-empty">{model.detailError || (model.selected?'正在读取…':'选择条目查看详情')}</div>}
      </section>
    </main>
    {panel && <Compose key={panel} panel={panel} close={()=>open(undefined)} notice={notice}
      settings={{desktop,open,manage,migrate}}
      draft={draft} edit={edit} session={session} refresh={refresh}/>}
    {message && <div role="status" className="lc-toast">{message}</div>}
  </div>
}

createRoot(document.getElementById('root')!).render(<>{window.littlecase?.panel&&<WindowsTitle/>}<App/></>)
