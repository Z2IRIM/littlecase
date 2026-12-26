import {useEffect,useState} from 'react'
import type {CSSProperties} from 'react'
import type {Session,Notice} from '../api'
import type {Panel} from '../Compose'
import {Icon,label,RoomDialog} from './RoomActions'

const animals={
  cat:'小猫',bunny:'小兔',bear:'小熊',puppy:'小狗',panda:'熊猫',penguin:'企鹅',
  fox:'狐狸',tiger:'小虎',koala:'考拉',frog:'青蛙',duck:'小鸭',owl:'猫头鹰',
  deer:'小鹿',seal:'海豹',hamster:'仓鼠',raccoon:'浣熊',lion:'狮子',sheep:'绵羊'
}
const tones={pine:'海松',blue:'钴蓝',iris:'鸢尾',rock:'岩灰'}
const themes={system:'跟随系统',light:'浅色',dark:'深色'}
const sizes={14:'小',15:'标准',17:'大'}
const defaults={avatar:'panda',avatars:true,tone:'pine',theme:'system',size:15}
const files=import.meta.glob<string>('../../../ios/App/Assets.xcassets/avatar-*.imageset/*.svg',{eager:true,query:'?raw',import:'default'})
const artwork=new Map<string,string>()
type Appearance=typeof defaults
type Options={value:Appearance;change:(patch:Partial<Appearance>)=>void}
export type Sheet=Panel|'appearance'|'avatar'|'rates'|'updates'

// Only persist known visual preferences on this computer, never session data or drafts.
function readAppearance(){
  try{
    const data=JSON.parse(localStorage.getItem('windows.appearance')||'{}')
    const result={...defaults}
    if(Object.hasOwn(animals,data.avatar))result.avatar=data.avatar
    if(Object.hasOwn(tones,data.tone))result.tone=data.tone
    if(Object.hasOwn(themes,data.theme))result.theme=data.theme
    if(Object.hasOwn(sizes,data.size))result.size=Number(data.size)
    if(typeof data.avatars==='boolean')result.avatars=data.avatars
    return result
  }catch{return defaults}
}

// Apply the same appearance to room, history, settings and native dialogs.
export function useAppearance(){
  const [value,set]=useState(readAppearance)
  function change(patch:Partial<Appearance>){
    const next={...value,...patch}
    set(next)
    try{localStorage.setItem('windows.appearance',JSON.stringify(next))}catch{/* Session only. */}
  }
  const style={'--tint':'var(--'+value.tone+')','--lw-size':value.size+'px'} as CSSProperties
  return {value,change,style}
}

// Share the bundled iPhone artwork without allowing external SVG sources.
export function Avatar({name}:{name:string}){
  if(!artwork.has(name)){
    const svg=files['../../../ios/App/Assets.xcassets/avatar-'+name+'.imageset/'+name+'.svg']
    artwork.set(name,URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'})))
  }
  return <img className="lw-user" src={artwork.get(name)} alt=""/>
}

// Show the host's saved preference and any registration failure, including after management closes.
function PanelHotkeyOption(){
  const [state,setState]=useState<PanelHotkeyState>()
  const [saving,setSaving]=useState(false)
  const [failure,setFailure]=useState('')
  const host=window.littlecase
  const hotkey=host?.panelHotkey
  useEffect(()=>{
    if(!host||!hotkey)return
    let active=true
    // Recheck ownership when returning from the separate management window.
    const read=async()=>{
      try{
        const current=await hotkey()
        if(active){setState(current);setFailure('')}
      }catch{if(active)setFailure('无法读取面板快捷键设置。')}
    }
    void read()
    const off=host.onManagementClose(read)
    return ()=>{active=false;off()}
  },[host,hotkey])
  // A conflict must not appear as a successful change.
  async function change(enabled:boolean){
    if(!hotkey||saving)return
    setSaving(true)
    try{setState(await hotkey(enabled));setFailure('')}
    catch{setFailure('无法保存面板快捷键设置。')}
    finally{setSaving(false)}
  }
  if(!hotkey)return null
  const error=failure||state?.error
  return <>
    <label className="lw-option" title="按 Ctrl + Space 显示或收起面板">
      <Icon name="keyboard"/><span>面板快捷键</span><span className="lw-tail">Ctrl + Space</span>
      <input type="checkbox" checked={state?.enabled??false} disabled={!state||saving}
        aria-label="Ctrl + Space 显示或收起面板" aria-describedby={error?'lw-hotkey-error':undefined}
        onChange={e=>void change(e.target.checked)}/>
    </label>
    {error&&<div id="lw-hotkey-error" role="status">{error}</div>}
  </>
}

// Keep administrative entries gated by the host's existing capability checks.
export function Preferences({session,online,desktop,open,manage,migrate,notice,value,count,update}:{
  update?:string
  count:number
  session:Session;online:boolean;desktop:SetupResult;open:(sheet:Sheet)=>void;manage:()=>void;migrate:()=>void;notice:Notice;value:Appearance
}){
  const [alerts,setAlerts]=useState<boolean>()
  useEffect(()=>{window.littlecase!.reminders().then(setAlerts).catch(()=>notice('无法读取提醒设置'))},[notice])
  // The existing Electron preference remains authoritative.
  async function notify(){
    try{setAlerts(await window.littlecase!.reminders(!alerts))}
    catch{notice('无法保存本机提醒设置')}
  }
  // The row is the hit target, with a single icon at the trailing edge.
  function row(icon:string,title:string,detail:string,action:()=>void){
    return <div className="lw-option lw-target"><Icon name={icon}/><span>{title}</span><span className="lw-tail">{detail}</span>
      <button className="lw-rowbutton" {...label(title)} onClick={action}><Icon name="next"/></button></div>
  }
  return <div className="lw-preferences"><div className="lw-groups">
    <div className="lw-account lw-target">
      <Avatar name={value.avatar}/>
      <span className="lw-info"><strong>{session.name}</strong><small>当前设备 · {online?'已连接':'正在重连'}</small></span>
      <button className="lw-rowbutton" {...label('更换本机头像')} onClick={()=>open('avatar')}><Icon name="next"/></button>
    </div>
    <h3 className="lw-group-title">连接</h3>
    <div className="lw-set">
      {row('pc','已配对设备',session.devices.length+' 台',()=>open('devices'))}
      {row('wave','传输速率',count?count+' 项':'空闲',()=>open('rates'))}
      {row('qr','添加设备','生成二维码',()=>open('invite'))}
    </div>
    <h3 className="lw-group-title">偏好</h3>
    <div className="lw-set">
      {row('sun','外观',themes[value.theme as keyof typeof themes],()=>open('appearance'))}
      <label className="lw-option"><Icon name="bell"/>新内容提醒<span className="lw-tail"/>
        <input type="checkbox" checked={alerts??false} disabled={alerts===undefined} onChange={notify}/></label>
      <PanelHotkeyOption/>
      {row('history','文件规则',session.policy.hours+' 小时 · '+session.policy.mb+' MB',()=>open('rules'))}
    </div>
    {update&&<><h3 className="lw-group-title">应用</h3><div className="lw-set">
      {row('retry','检查更新',update,()=>open('updates'))}
    </div></>}
    {(desktop.admin||desktop.legacy)&&<>
      <h3 className="lw-group-title">管理</h3><div className="lw-set">
        {desktop.admin&&row('system','服务管理','',manage)}
        {desktop.legacy&&row('system','导入服务管理','',migrate)}
      </div>
    </>}
  </div></div>
}

// Changes are immediately visible behind the appearance sheet.
export function AppearanceDialog({value,change,avatar,close,message}:Options&{avatar:boolean;close:()=>void;message:string}){
  return <RoomDialog title={avatar?'本机头像':'外观'} close={close} message={message}>
    {avatar?<div className="lw-avatars">{Object.entries(animals).map(([key,title])=>
      <button {...label(title)} key={key} aria-pressed={value.avatar===key} onClick={()=>change({avatar:key})}><Avatar name={key}/></button>)}</div>:
      <>
        <div className="lw-choices">{Object.entries(themes).map(([key,title])=>
          <button key={key} {...label(title)} aria-pressed={value.theme===key} onClick={()=>change({theme:key})}>
            <Icon name={key==='system'?key:key==='light'?'sun':'moon'}/></button>)}</div>
        <p className="lw-small">主题色</p>
        <div className="lw-colors">{Object.entries(tones).map(([key,title])=>
          <button key={key} {...label(title)} style={{background:'var(--'+key+')'}} aria-pressed={value.tone===key}
            onClick={()=>change({tone:key})}>{value.tone===key&&<Icon name="ok"/>}</button>)}</div>
        <p className="lw-small">消息字号</p>
        <div className="lw-choices">{Object.entries(sizes).map(([key,title])=>
          <button key={key} {...label(title)} data-val={key} aria-pressed={value.size===Number(key)}
            onClick={()=>change({size:Number(key)})}><Icon name="type"/></button>)}</div>
        <div className="lw-row lw-local"><div className="lw-message"><span className="lw-bubble">好，放在游记的第一页。</span></div></div>
        <label className="lw-option"><Icon name="pc"/>显示设备头像<span className="lw-tail"/>
          <input type="checkbox" checked={value.avatars} onChange={e=>change({avatars:e.target.checked})}/></label>
      </>}
  </RoomDialog>
}
