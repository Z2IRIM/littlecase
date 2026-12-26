import {useContext,useEffect,useRef,useState} from 'react'
import {api,receipt,type Notice,type Policy} from '../api'
import {useUploads} from '../Transfers'
import {ActiveTransfers,Icon,label} from './RoomActions'

// Keep files staged until explicit send. Text and file operations have separate receipts.
export function Composer({active,policy,done,notice,dirty}:{active:boolean;policy:Policy;done:()=>void;notice:Notice;dirty:(value:boolean)=>void}){
  const [draft,edit]=useState('')
  const [busy,sending]=useState(false)
  const [pending,stage]=useState<File[]>([])
  const [over,dragging]=useState(false)
  const [menu,toggle]=useState(false)
  const anchor=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLTextAreaElement>(null)
  const files=useRef<HTMLInputElement>(null)
  const photos=useRef<HTMLInputElement>(null)
  const op=useRef('')
  const {queue,setQueue,change,add}=useUploads(done)
  const transfers=useContext(ActiveTransfers)
  useEffect(()=>dirty(!!draft||busy||pending.length>0||queue.some(j=>j.state!=='已发送'&&j.state!=='已取消')),
    [dirty,draft,busy,pending,queue])

  // The renderer can finish handing bytes to Electron long before the network write completes.
  function uploadLabel(op:string){
    const task=transfers.find(job=>job.direction==='up'&&job.operation===op)
    if(!task?.total)return ''
    return ' '+Math.min(99,Math.floor(100*task.bytes/task.total))+'%'
  }

  // Preserve the operation id on uncertain delivery, clearing it only when the draft changes.
  function write(text:string){
    op.current=''
    edit(text)
  }
  // Enter sends one text message. A failed send leaves the editor intact.
  async function send(){
    if(busy||!draft.trim())return
    sending(true)
    toggle(false)
    const id=op.current ||= crypto.randomUUID()
    try{
      try{await api('texts',{op:id,text:draft})}
      catch(e){if(!await receipt(id))throw e}
      write('')
      done()
    }catch(e){notice((e as Error).message)}
    finally{sending(false);input.current?.focus()}
  }
  useEffect(()=>{
    const fields=[files.current!,photos.current!]
    const cancel=()=>{void window.littlecase?.panel?.('picked')}
    fields.forEach(field=>field.addEventListener('cancel',cancel))
    return ()=>fields.forEach(field=>field.removeEventListener('cancel',cancel))
  },[])
  // Native file pickers can briefly move focus outside a non-pinned flyout.
  function pick(photo:boolean){
    toggle(false)
    void window.littlecase?.panel?.('picking')
    const field=photo?photos:files
    field.current?.click()
  }
  // Snapshot the live FileList before clearing the input or returning from the drop event.
  function collect(list:FileList|null){
    const selection=Array.from(list||[])
    if(selection.length)stage(rows=>[...rows,...selection])
    toggle(false)
  }
  useEffect(()=>{
    if(!active){toggle(false);dragging(false);return}
    // Do not intercept ordinary clipboard editing or composition inside a field.
    function paste(e:ClipboardEvent){
      const data=e.clipboardData
      if(!data)return
      if(data.files.length){e.preventDefault();collect(data.files);return}
      if(busy||(e.target as HTMLElement).closest('input,textarea,select,[contenteditable]'))return
      const text=data.getData('text/plain')
      if(text){
        e.preventDefault()
        if(draft.length+text.length>100000)return notice('文字超过 100000 字符')
        write(draft+text)
        input.current?.focus()
      }
    }
    // Only drags containing files should enter the staging area.
    function drag(e:DragEvent){
      e.preventDefault()
      if(e.dataTransfer?.types.includes('Files'))dragging(true)
    }
    function leave(e:DragEvent){if(!e.relatedTarget)dragging(false)}
    function drop(e:DragEvent){e.preventDefault();dragging(false);collect(e.dataTransfer?.files||null)}
    function outside(e:PointerEvent){if(!anchor.current?.contains(e.target as Node))toggle(false)}
    function escape(e:KeyboardEvent){
      if(e.key==='Escape'&&menu){e.preventDefault();toggle(false)}
    }
    window.addEventListener('paste',paste)
    window.addEventListener('dragover',drag)
    window.addEventListener('dragleave',leave)
    window.addEventListener('drop',drop)
    window.addEventListener('pointerdown',outside)
    window.addEventListener('keydown',escape,true)
    return ()=>{
      window.removeEventListener('paste',paste)
      window.removeEventListener('dragover',drag)
      window.removeEventListener('dragleave',leave)
      window.removeEventListener('drop',drop)
      window.removeEventListener('pointerdown',outside)
      window.removeEventListener('keydown',escape,true)
    }
  },[active,menu,busy,draft,notice])

  return <>
    <div className="lw-compose">
      {queue.length>0&&<section className="lw-jobs" aria-label="传输记录">
        {queue.map(job=><div className="lw-inline" key={job.op}>
          <span className="lw-info"><strong>{job.file.name}</strong>
            <small role="status">{job.state}{job.cancel?uploadLabel(job.op):''}</small></span>
          {job.cancel||job.state==='排队中'?
            <button {...label('取消上传')} className="lw-mini" onClick={job.cancel||(()=>change(job.op,{state:'已取消'}))}><Icon name="x"/></button>:
            <>
              {job.state!=='已发送'&&<button className="lw-mini" {...label('重试上传')} onClick={()=>change(job.op,{state:'排队中'})}><Icon name="retry"/></button>}
              <button className="lw-mini" {...label('移除记录')} onClick={()=>setQueue(q=>q.filter(x=>x.op!==job.op))}><Icon name="x"/></button>
            </>}
        </div>)}
      </section>}
      {pending.length>0&&<div className="lw-pending">
        <div className="lw-info" title={pending.map(f=>f.name).join('\n')}>
          <strong>{pending.length>1?pending.length+' 个文件':pending[0].name}</strong>
          <small>保留 {policy.hours} 小时 · 单件上限 {policy.mb} MB</small>
        </div>
        <button className="lw-secondary" {...label('取消附件')} onClick={()=>stage([])}><Icon name="x"/></button>
        <button className="lw-primary" {...label('发送附件')} onClick={()=>{add(pending);stage([])}}><Icon name="arrow"/></button>
      </div>}
      <div className="lw-line">
        <div className="lw-anchor" ref={anchor}>
          {[photos,files].map((ref,i)=><input key={i} ref={ref} hidden type="file" multiple accept={i===0?'image/*':undefined}
            onChange={e=>{
              void window.littlecase?.panel?.('picked')
              collect(e.target.files)
              e.target.value=''
            }}/>)}
          <button className="lw-add" {...label('添加附件')} aria-expanded={menu} onClick={()=>toggle(!menu)}><Icon name="plus"/></button>
          {menu&&<div className="lw-popup">
            <button {...label('照片')} onClick={()=>pick(true)}><Icon name="photo"/></button>
            <button {...label('文件')} onClick={()=>pick(false)}><Icon name="folder"/></button>
          </div>}
        </div>
        <div className="lw-input">
          <textarea ref={input} aria-label="发消息" placeholder="发消息" value={draft} rows={1} maxLength={100000}
            readOnly={busy} onChange={e=>write(e.target.value)} onKeyDown={e=>{
              if(e.key!=='Enter'||e.shiftKey||e.nativeEvent.isComposing||e.keyCode===229)return
              e.preventDefault()
              void send()
            }}/>
          <button className="lw-send" {...label('发送文字')} disabled={busy||!draft.trim()} onClick={send}><Icon name="arrow"/></button>
        </div>
      </div>
    </div>
    {over&&<div className="lw-drop">松开添加附件</div>}
  </>
}
