import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react'
import type {Rates} from './RateMeter'
import {api,copyText,type Item,type Notice,type Stored} from '../api'

export const ActiveTransfers=createContext<Rates['jobs']>([])

// Use the bundled symbol sheet, including for accessible icon-only actions.
export function Icon({name}:{name:string}){
  return <svg aria-hidden="true" className="lw-i lc-art"><use href={'#lw-'+name}/></svg>
}

// Keep keyboard names and native hover labels in sync on the compact panel.
export function label(name:string){
  return {title:name,'aria-label':name}
}

// Let the native dialog own focus, Escape and restoration to the originating card.
export function RoomDialog({title,tools,children,close,viewer=false,message}:{
  title:string;tools?:ReactNode;children:ReactNode;close:()=>void;viewer?:boolean;message:string
}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  return <dialog ref={ref} className={'lw-overlay'+(viewer?' lw-viewer':'')} aria-label={title}
    onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <div className="lw-dialog">
      <div className="lw-bar">
        <h2 title={title}>{title}</h2>
        <div className="lw-tools">{tools}<button className="lw-close" {...label('关闭')} onClick={close}><Icon name="x"/></button></div>
      </div>
      <div className="lw-body">{children}</div>
    </div>
    {message&&<div className="lw-toast" role="status">{message}</div>}
  </dialog>
}

// The authenticated preview route is the only media source on this surface.
export function preview(file:Stored){
  return '/api/files/'+file.id+'/preview'
}

// Only list surfaces select a derivative. Reader, copy and save always request the full file.
export function thumbnail(file:Stored){
  return file.thumbnail?'/api/files/'+file.id+'/thumbnail':preview(file)
}

// Re-encode one decoded frame at the original dimensions, never the displayed thumbnail.
async function copyPicture(file:Stored,notice:Notice){
  try{
    const image=new Image()
    image.src=preview(file)
    await image.decode()
    const canvas=document.createElement('canvas')
    if(image.naturalWidth*image.naturalHeight>64*1024*1024)return notice('图片过大，请下载原件')
    canvas.width=image.naturalWidth
    canvas.height=image.naturalHeight
    const context=canvas.getContext('2d')
    if(!context)throw new Error()
    context.drawImage(image,0,0)
    const png=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'))
    if(!png||!await window.littlecase?.copyImage?.(new Uint8Array(await png.arrayBuffer())))throw new Error()
    notice('已复制图片')
    return true
  }catch{notice('图片复制失败，请检查原件或下载后重试')}
}

// The timeline summary is truncated by the service; copy the full payload only.
async function copyMessage(item:Item,notice:Notice){
  try{
    const text=item.text??(await api<Item>('items/'+item.id)).text
    if(text===undefined)throw new Error()
    return await copyText(text,notice)
  }catch{notice('无法读取原文，请检查连接')}
}

// Saving always uses the native destination chooser and the original server bytes.
async function save(file:Stored,notice:Notice){
  try{
    const result=await window.littlecase!.save(file.id,file.name)
    if(result==='saved')notice('已保存')
    else if(result!=='cancelled')notice('未完成保存，请检查原件和本机空间')
  }catch{notice('无法保存原件')}
}

// Render separate actions beside the content, never nested inside its opening button.
export function Actions({item,notice,round=false}:{item:Item;notice:Notice;round?:boolean}){
  const file=item.file
  const transfer=useContext(ActiveTransfers).find(job=>job.direction==='down'&&job.fileId===file?.id)
  const fraction=transfer?.total?Math.min(1,transfer.bytes/transfer.total):0
  const [copied,feedback]=useState(false)
  const [busy,sending]=useState(false)
  useEffect(()=>{
    if(!copied)return
    const timer=setTimeout(()=>feedback(false),1450)
    return ()=>clearTimeout(timer)
  },[copied])
  // A checkmark is only shown after the host acknowledges the write.
  async function copy(){
    sending(true)
    feedback(false)
    const ok=file?await copyPicture(file,notice):await copyMessage(item,notice)
    feedback(!!ok)
    sending(false)
  }
  const button=<button className="lw-mini" {...label(file?'复制图片':'复制文字')} disabled={busy} onClick={copy}>
    <Icon key={String(copied)} name={copied?'ok':'copy'}/></button>
  if(file?.state==='ready')return <>
    {file.mime.startsWith('image/')&&button}
    <button className={round?'lw-round':'lw-mini'} {...label('下载原件')} onClick={()=>save(file,notice)}>
      {transfer&&<svg className="lw-wheel lc-art" viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="16" pathLength="1" strokeDasharray={fraction+' 1'}/>
      </svg>}
      <Icon name={transfer?'arrow':'down'}/>
    </button>
  </>
  if(item.type==='text'||item.text)return button
  return null
}
