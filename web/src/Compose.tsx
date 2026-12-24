import { useEffect,useRef,useState,type FormEvent } from 'react'
import { api,receipt,type Session,type Notice } from './api'
import { mark } from './marks'
import { DeviceList } from './Connection'

export type Panel = 'devices'|'rules'|'text'
type Props = { panel:Panel; session:Session; close:()=>void; notice:Notice
  draft:string; edit:(text:string)=>void; refresh:()=>void }

// Keep the user's draft and operation id until a server acknowledgement arrives.
export function Compose({panel,session,close,notice,draft,edit,refresh}:Props) {
  const ref=useRef<HTMLDialogElement>(null)
  const op=useRef('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const text=panel==='text'
  const title={devices:'设备管理',rules:'文件设置',text:'发文字'}[panel]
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
      {panel==='devices' ? <DeviceList session={session} notice={notice}/> :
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
            <button type="button" className="lc-outline" disabled={busy} onClick={close}>取消</button>
            <button className="lc-blue" disabled={busy || (text&&!draft.trim())}>{text?'发送':'保存'}</button>
          </div>
        </form>}
    </div>
  </dialog>
}
