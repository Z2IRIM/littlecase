import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {Session} from '../api'
import {Compose} from '../Compose'
import type {Drafts} from '../Interaction'
import {Composer} from './Composer'
import {Feed,History,type Inspect} from './Feed'
import {Preferences,AppearanceDialog,useAppearance,type Sheet} from './Preferences'
import {Reader,type Selection} from './Reader'
import {picture} from './Picture'
import {ActiveTransfers,Icon,label} from './RoomActions'
import {Symbols} from './Symbols'
import {RateButton,RatePanel,useRates} from './RateMeter'
import {UpdatePanel,useUpdates} from './UpdatePanel'
import './room.css'
import './overlays.css'
import './compact.css'
import './windows.css'

type Props={session:Session;revision:number;online:boolean;refresh:()=>void;desktop:SetupResult
  invite:boolean;manage:()=>void;migrate:()=>void}
const pages=[['room','room','chat'],['history','历史','history'],['settings','设置','gear']]

// Setup and the separate administrative renderer retain a draggable title bar and window controls.
export function WindowsTitle(){
  const [admin,manage]=useState(false)
  useEffect(()=>window.littlecase?.onConsole?.(manage),[])
  return <><Symbols/><header className={'win-title'+(admin?' win-admin':'')}>
    <strong>LittleCase</strong>
    <button {...label('最小化')} onClick={()=>window.littlecase?.panel?.('minimize')}><Icon name="minus"/></button>
    <button {...label('最大化或还原')} onClick={()=>window.littlecase?.panel?.('maximize')}><Icon name="max"/></button>
    <button {...label('关闭窗口')} onClick={()=>window.littlecase?.panel?.('close')}><Icon name="x"/></button>
  </header></>
}

// The renderer retains a single mounted room across tray toggles and discards it on revocation.
export function WindowsRoom({session,revision,online,desktop,invite,manage,migrate,refresh}:Props){
  const [page,go]=useState('room')
  const [history,visited]=useState(false)
  const [sheet,open]=useState<Sheet|undefined>(invite?'invite':undefined)
  const [selection,select]=useState<Selection>()
  const [message,notice]=useState('')
  const [drafts]=useState<Drafts>(()=>new Map())
  const [pinned,pin]=useState(false)
  const rail=useRef<HTMLElement>(null)
  const shell=useRef<HTMLDivElement>(null)
  const appearance=useAppearance()
  const rates=useRates()
  const updates=useUpdates(online,session.id)
  const [dirty,setDirty]=useState(false)
  const installing=updates.state?.phase==='installing'
  const meter=<RateButton rates={rates} open={()=>open('rates')}/>
  const modal=!!sheet||!!selection
  useEffect(()=>{
    const host=window.littlecase!
    const offEdge=host.onPanelEdge?.(edge=>{if(shell.current)shell.current.dataset.edge=edge})
    const offShow=host.onPanelShow?.(()=>{
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
        shell.current?.animate([{opacity:.45,translate:shell.current.dataset.edge==='top'?'0 -9px':'0 9px'},{opacity:1,translate:'0 0'}],
          {duration:185,easing:'cubic-bezier(.18,.85,.28,1)'})
    })
    const offOpen=host.onOpen(id=>{open(undefined);select({id,images:[]})})
    void host.panel?.('room').then(result=>pin(!!result))
    return ()=>{offEdge?.();offShow?.();offOpen()}
  },[])
  useEffect(()=>{
    // Leave Escape to menus, native dialogs and the IME before hiding the flyout.
    function escape(e:KeyboardEvent){
      if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing&&!modal)void window.littlecase?.panel?.('hide')
    }
    window.addEventListener('keydown',escape)
    return ()=>window.removeEventListener('keydown',escape)
  },[modal])
  useEffect(()=>{
    if(!message)return
    const timer=setTimeout(()=>notice(''),2400)
    return ()=>clearTimeout(timer)
  },[message])
  useLayoutEffect(()=>{
    const nav=rail.current!
    // Measure the selected button because Settings is anchored to the bottom.
    function update(){
      const active=nav.querySelector<HTMLElement>('[aria-current]')!
      const track=nav.querySelector<HTMLElement>('.lw-track')!
      track.style.transform='translateY('+active.offsetTop+'px)'
    }
    const observer=new ResizeObserver(update)
    observer.observe(nav)
    update()
    return ()=>observer.disconnect()
  },[page])
  const inspect:Inspect=(item,items)=>{
    const initial=picture(item)?item:undefined
    notice('')
    select({id:item.id,initial,images:initial?items.filter(picture):[]})
  }
  // A deliberate check bypasses the daily timer. Reopening a running or verified update preserves it.
  function openPreference(next:Sheet){
    open(next)
    if(next!=='updates'||!updates.state)return
    if(['idle','latest','empty','offer'].includes(updates.state.phase))void updates.command('check')
  }
  // Never alter the underlying draft or scroll position when dismissing a detail.
  function close(){
    select(undefined)
    open(undefined)
    notice('')
  }
  return <main className="win-room" data-theme={appearance.value.theme}>
    <ActiveTransfers.Provider value={rates.jobs}>
    <div className="lw-window" ref={shell} style={appearance.style}>
      <div className="lw-work">
        <div className="lw-sys">
          <button data-do="pin" {...label(pinned?'取消固定':'固定面板')} aria-pressed={pinned}
            onClick={async()=>pin(!!await window.littlecase?.panel?.('pin'))}><Icon name="pin"/></button>
          <button {...label('收起面板')} onClick={()=>window.littlecase?.panel?.('hide')}><Icon name="x"/></button>
        </div>
        <nav className="lw-rail" ref={rail} aria-label="主导航">
          <div className="lw-brand"><svg width="25" height="25" aria-label="LittleCase"><use href="#lw-brand"/></svg></div>
          <span className="lw-track"/>
          {pages.map(([key,title,icon])=><button key={key} {...label(title)} aria-current={page===key?'page':undefined}
            onClick={()=>{if(key==='history')visited(true);go(key)}}><Icon name={icon}/>
            {key==='settings'&&updates.state?.offer&&<span className="lw-upgrade-dot" aria-label="有新版本"/>}</button>)}
        </nav>
        <div className="lw-content">
          <section data-pane="room" aria-label="room" hidden={page!=='room'}>
            <div className="lw-head"><h1>room</h1>
              {meter}
              <div className="lw-status">
                <span className="lw-dot" data-offline={!online}/>
                <button className="lw-devices" {...label(online?'管理设备 · '+session.devices.length+' 台设备':'正在重连，点击重新连接')} onClick={online?()=>open('devices'):refresh}>
                  <Icon name={online?'devices':'retry'}/></button>
              </div>
            </div>
            <Feed session={session} revision={revision} notice={notice} inspect={inspect} choose={()=>open('avatar')}
              avatar={appearance.value.avatars?appearance.value.avatar:undefined}/>
            <Composer active={!modal&&page==='room'} policy={session.policy} done={refresh} notice={notice} dirty={setDirty}/>
          </section>
          <section data-pane="history" aria-label="历史" hidden={page!=='history'}>
            <div className="lw-head"><h1>历史</h1>{meter}</div>
            {history&&<History active={page==='history'} revision={revision} notice={notice} inspect={inspect}/>}
          </section>
          <section data-pane="settings" aria-label="设置" hidden={page!=='settings'}>
            <div className="lw-head"><h1>设置</h1>{meter}</div>
            {page==='settings'&&<Preferences session={session} online={online} desktop={desktop}
              update={updates.state?.offer?'有新版本':updates.state?.current}
              open={openPreference} manage={manage} migrate={migrate} notice={notice} value={appearance.value} count={rates.jobs.length}/>}
          </section>
        </div>
      </div>
      {sheet==='updates'?updates.state&&<UpdatePanel state={updates.state} command={updates.command}
        close={()=>{if(!installing)close()}} dirty={dirty||drafts.size>0||rates.jobs.length>0}/>:
        sheet==='rates'?<RatePanel rates={rates} close={close}/>:sheet&&(sheet==='appearance'||sheet==='avatar'?<AppearanceDialog avatar={sheet==='avatar'} {...appearance} close={close} message={message}/>:
        <Compose key={sheet} panel={sheet} close={close} settings={{desktop,open,manage,migrate}} session={session}
          refresh={refresh} draft="" edit={()=>{}} notice={notice} message={message}/>)}
      {selection&&<Reader key={selection.id} selection={selection} close={close} drafts={drafts} revision={revision} notice={notice} message={message}/>}
      {!modal&&message&&<div className="lw-toast" role="status">{message}</div>}
    </div>
    </ActiveTransfers.Provider>
  </main>
}
