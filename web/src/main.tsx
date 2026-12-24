import { useState,useEffect,useCallback,useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { api,type Session } from './api'
import { Brand,mark } from './marks'
import { Pairing } from './Connection'
import { Compose,type Panel } from './Compose'
import { Timeline,useTimeline } from './Timeline'
import { Transfers } from './Transfers'
import { Detail } from './Detail'
import type { Drafts } from './Interaction'
import './inbox.css'
import './app.css'

// Unmount the complete private UI as soon as any request reports revocation.
function App() {
  const [session,set]=useState<Session>()
  const [reason,explain]=useState('')
  const [busy,loading]=useState(true)
  const [online,connect]=useState(false)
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
  useEffect(()=>{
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
    window.addEventListener('online',refresh)
    window.addEventListener('pageshow',refresh)
    return ()=>{
      window.removeEventListener('online',refresh)
      window.removeEventListener('pageshow',refresh)
    }
  },[refresh])
  useEffect(()=>{
    if(!session)return
    const feed=new EventSource('/api/events?after='+session.revision)
    feed.onopen=()=>{connect(true);refresh()}
    feed.onmessage=event=>{
      if(window.littlecase){
        const data=JSON.parse(event.data)
        for(const change of data.changes)if(change.action==='create')window.littlecase.notify(change.item)
      }
      refresh()
    }
    feed.onerror=()=>{connect(false);refresh()}
    const timer=setInterval(refresh,60000)
    function wake(){if(!document.hidden)refresh()}
    document.addEventListener('visibilitychange',wake)
    return ()=>{
      feed.close()
      clearInterval(timer)
      document.removeEventListener('visibilitychange',wake)
    }
  },[session?.id,refresh])
  if(!session && busy) return <main className="connect-page"><Brand/></main>
  if(!session && reason && !reason.includes('已断开')) return <main className="connect-page">
    <section className="lc-dialog lc-config"><Brand/><p role="alert">{reason}</p>
      <button className="lc-blue" onClick={refresh}>重新连接</button></section>
  </main>
  if(!session) return <Pairing reload={refresh} reason={reason}/>
  return <Inbox key={session.id} session={session} online={online} refresh={refresh} revision={refreshNo}/>
}

// Preserve composition drafts, selected detail and searches on background refresh.
function Inbox({session,online,refresh,revision}:{
  session:Session;online:boolean;refresh:()=>void;revision:number
}) {
  const [panel,open]=useState<Panel>()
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
      <button className="lc-plain" onClick={()=>open('rules')}>{mark('settings')}文件设置</button>
    </header>
    {!online && <div role="status" className="offline">连接中断，内容可能已更新。<button onClick={refresh}>重新连接</button></div>}
    <main className="lc-body" data-open={model.open}>
      <aside className="lc-side" aria-label="收件箱列表" ref={model.side}>
        <h2>收件箱</h2>
        <Transfers policy={session.policy} write={write} done={refresh} active={!panel}/>
        <Timeline model={model}/>
      </aside>
      <section className="lc-view" aria-label="条目详情" ref={model.view}>
        <button className="lc-back" onClick={model.back}>{mark('back')}收件箱</button>
        {model.item?<Detail item={model.item} key={model.item.id} notice={notice} drafts={drafts} reload={model.reload}/>:
          <div className="lc-empty">{model.detailError || (model.selected?'正在读取…':'选择条目查看详情')}</div>}
      </section>
    </main>
    {panel && <Compose panel={panel} close={()=>open(undefined)} notice={notice}
      draft={draft} edit={edit} session={session} refresh={refresh}/>}
    {message && <div role="status" className="lc-toast">{message}</div>}
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)
