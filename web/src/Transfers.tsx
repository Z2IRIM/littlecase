import { useEffect,useRef,useState } from 'react'
import { disconnected,receipt,type Policy } from './api'
import { mark } from './marks'

type Job={file:File; op:string; state:string; progress:number; cancel?:()=>void}
type Props={policy:Policy; write:(s?:string)=>void; done:()=>void; active:boolean}

// Keep cancellation, concurrency and durable operation ids identical across the desktop and browser.
export function useUploads(done:()=>void) {
  const [queue,setQueue]=useState<Job[]>([])
  const uploads=useRef(new Map<string,XMLHttpRequest>())
  const running=useRef(0)
  const mounted=useRef(true)
  useEffect(()=>()=>{
    mounted.current=false
    for (const xhr of uploads.current.values()) xhr.abort()
  },[])
  // Only queue files after the calling surface has accepted the selection.
  function add(files:FileList|File[]) {
    setQueue(q=>[...q.filter(j=>j.state!=='已发送'),...Array.from(files,file=>({
      file,op:crypto.randomUUID(),state:'排队中',progress:0
    }))])
  }
  function change(op:string,data:Partial<Job>) {
    setQueue(rows=>rows.map(j=>j.op===op ? {...j,...data} : j))
  }
  useEffect(()=>{
    for (const {file,op,state} of queue) {
      if (running.current>=3) break
      if (state!=='排队中' || uploads.current.has(op)) continue
      const xhr=new XMLHttpRequest()
      uploads.current.set(op,xhr)
      running.current++
      let cancelled=false
      const cancel=()=>xhr.abort()
      change(op,{state:'上传中',progress:0,cancel})
      xhr.open('POST','/api/files')
      xhr.setRequestHeader('Content-Type','application/octet-stream')
      xhr.setRequestHeader('X-Operation',op)
      xhr.setRequestHeader('X-File-Name',encodeURIComponent(file.name))
      if(window.littlecase?.rates)xhr.setRequestHeader('X-LittleCase-Size',String(file.size))
      xhr.upload.onprogress=e=>change(op,{progress:Math.round(100*e.loaded/(e.total||file.size||1))})
      xhr.onabort=()=>{cancelled=true}
      xhr.onloadend=async()=>{
        uploads.current.delete(op)
        running.current--
        if (!mounted.current) return
        if (xhr.status===401) disconnected()
        let message=cancelled?'已取消':'上传中断'
        let saved=false
        try {
          if (xhr.status) {
            const result=JSON.parse(xhr.responseText)
            saved=xhr.status===200 && !!result.id
            message=result.message ?? message
          } else saved=Boolean(await receipt(op))
        } catch { message='状态未知，可重试核对' }
        change(op,{state:saved?'已发送':message,cancel:undefined})
        if (saved) done()
      }
      xhr.send(file)
    }
  },[queue,done])
  return {queue,setQueue,add,change}
}

// The browser and Mac keep their immediate drag, paste and file picker behavior.
export function Transfers({policy,write,done,active}:Props) {
  const picker=useRef<HTMLInputElement>(null)
  const [over,setOver]=useState(false)
  const {queue,setQueue,add,change}=useUploads(done)
  useEffect(()=>{
    function paste(e:ClipboardEvent) {
      if (!active || !e.clipboardData || (e.target as HTMLElement)?.closest('textarea,input,select,[contenteditable]')) return
      const data=e.clipboardData
      if (data.files.length) {e.preventDefault();add(data.files)}
      else if (data.getData('text/plain')) {e.preventDefault();write(data.getData('text/plain'))}
    }
    function drop(e:DragEvent) {
      e.preventDefault()
      setOver(false)
      if (active && e.dataTransfer?.files.length) add(e.dataTransfer.files)
    }
    function drag(e:DragEvent) {e.preventDefault();if (active) setOver(true)}
    function leave(e:DragEvent) {if (!e.relatedTarget) setOver(false)}
    window.addEventListener('paste',paste)
    window.addEventListener('dragover',drag)
    window.addEventListener('dragleave',leave)
    window.addEventListener('drop',drop)
    return ()=>{
      window.removeEventListener('paste',paste)
      window.removeEventListener('dragover',drag)
      window.removeEventListener('dragleave',leave)
      window.removeEventListener('drop',drop)
    }
  },[active,write])
  return <>
    <div className={'lc-drop'+(over?' lc-over':'')}>
      <input type="file" multiple hidden ref={picker} onChange={e=>{if(e.target.files)add(e.target.files);e.target.value=''}}/>
      <div className="lc-pair">
        <button className="lc-blue" onClick={()=>picker.current?.click()}>{mark('upload')}发文件</button>
        <button className="lc-outline" onClick={()=>write()}>{mark('write')}发文字</button>
      </div>
      <div className="lc-hint">拖入文件或粘贴截图</div>
      <div className="lc-policy">保留 {policy.hours} 小时 · 单件上限 {policy.mb} MB</div>
    </div>
    {queue.length>0 && <section aria-label="传输记录" className="transfers">
      {queue.map(j=><div key={j.op}>
        <div className="lc-line"><span>{j.file.name}</span>
          <small role="status">{j.state}{j.cancel?' '+j.progress+'%':''}</small>
          {j.cancel || j.state==='排队中' ?
            <button onClick={j.cancel || (()=>change(j.op,{state:'已取消'}))}>取消</button> :
            <>
              {j.state!=='已发送' && <button onClick={()=>change(j.op,{state:'排队中'})}>重试</button>}
              <button aria-label="移除记录" onClick={()=>setQueue(q=>q.filter(x=>x.op!==j.op))}>{mark('close')}</button>
            </>}
        </div>
        {j.cancel && <progress max={100} value={j.progress}/>}
      </div>)}
    </section>}
  </>
}
