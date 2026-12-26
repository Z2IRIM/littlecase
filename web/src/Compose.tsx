import { useEffect,useRef,useState,type FormEvent } from 'react'
import { api,receipt,type Session,type Notice } from './api'
import { mark } from './marks'
import { DeviceList } from './Connection'
import {Icon,label} from './windows/RoomActions'

export type Panel = 'devices'|'rules'|'text'|'invite'|'settings'
type SettingsProps={desktop?:SetupResult;open:(page:Panel)=>void;manage:()=>void;migrate:()=>void}
type Props = { panel:Panel; session:Session; close:()=>void; notice:Notice; message?:string
  draft:string; edit:(text:string)=>void; refresh:()=>void;settings:SettingsProps }

// Entries depend on local management capability, independent of inbox membership.
function Settings({session,options,close}:{session:Session;options:SettingsProps;close:()=>void}){
  const {desktop,open,manage,migrate}=options
  const [remind,setRemind]=useState<boolean>()
  const [error,report]=useState('')
  useEffect(()=>{window.littlecase?.reminders().then(setRemind)},[])
  async function toggle(){
    try{setRemind(await window.littlecase!.reminders(!remind))}
    catch{report('无法保存本机提醒设置。')}
  }
  function entry(icon:string,title:string,detail:string,click:()=>void){
    return <button className="setup-option" onClick={click}>{mark(icon)}<span><strong>{title}</strong><small>{detail}</small></span>{mark('arrow')}</button>
  }
  return <div className="setup-settings">
    <p>{session.name} · {desktop?.origin}</p>
    {entry('devices','设备管理',session.devices.length+' 台已连接',()=>open('devices'))}
    {entry('settings','文件设置',session.policy.hours+' 小时 · '+session.policy.mb+' MB',()=>open('rules'))}
    {entry('bell','新内容提醒',remind?'本机已开启':'本机已关闭',toggle)}
    {desktop?.admin&&entry('server','服务管理','通过 SSH 管理服务、设备授权和存储',()=>{close();manage()})}
    {desktop?.legacy&&entry('server','导入服务管理','验证本机已有的管理连接',()=>{close();migrate()})}
    {error&&<div role="alert">{error}</div>}
  </div>
}

// Keep the user's draft and operation id until a server acknowledgement arrives.
export function Compose({panel,session,close,notice,draft,edit,refresh,settings,message}:Props) {
  const compact=!!window.littlecase?.panel
  const ref=useRef<HTMLDialogElement>(null)
  const op=useRef('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const text=panel==='text'
  const title={devices:'设备管理',rules:'文件设置',text:'发文字',settings:'设置',invite:'添加设备'}[panel]
  useEffect(()=>{ref.current?.showModal()},[])
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setBusy(true)
    const form=new FormData(event.currentTarget)
    try {
      if (text) {
        const id=op.current ||= crypto.randomUUID()
        try { await api('texts',{op:id,text:draft}) }
        catch (e) { if (!await receipt(id)) throw e }
        edit('')
      } else {
        await api('file-policy',{hours:Number(form.get('hours')),mb:Number(form.get('mb'))},'PUT')
      }
      close()
      refresh()
      notice(text?'已发送':'文件设置已保存')
    } catch (e) {setError((e as Error).message)}
    finally {setBusy(false)}
  }
  return <dialog ref={ref} className="lc-dialog" aria-label={title} onCancel={e=>{e.preventDefault(); if (!busy) close()}}>
    <div className="lc-line"><h2>{title}</h2><button className="lc-plain" aria-label="关闭" disabled={busy} onClick={close}>{mark('close')}</button></div>
    <div className="lc-dialog-body">
      {panel==='settings'?<Settings session={session} options={settings} close={close}/>:
       panel==='devices'||panel==='invite' ? <DeviceList session={session} notice={notice} issue={panel==='invite'}/> :
        <form onSubmit={submit}>
          {text ? <textarea autoFocus aria-label="文字内容" rows={7} placeholder="输入或粘贴文字" disabled={busy}
            maxLength={100000} value={draft} onChange={e=>{op.current='';edit(e.target.value)}}/> :
            <>
              <label>保留时长（小时）<input type="number" name="hours" required min="1" defaultValue={session.policy.hours}/></label>
              <label>单文件上限（MB）<input type="number" name="mb" required min="1" defaultValue={session.policy.mb}/></label>
              <p>仅对之后开始的上传生效。上传成功后开始计时，已有文件的到期时间不变。1 MB 为 100 万字节。</p>
            </>}
          {error && <div role="alert" className="lc-error">{error}</div>}
          <div className="lc-actions">
            {!compact&&<button type="button" className="lc-outline" disabled={busy} onClick={close}>取消</button>}
            <button className="lc-blue" disabled={busy || (text&&!draft.trim())} {...label(text?'发送':'保存')}>
              {compact?<Icon name="ok"/>:text?'发送':'保存'}</button>
          </div>
        </form>}
    </div>
    {message&&<div role="status" className="lw-toast">{message}</div>}
  </dialog>
}
