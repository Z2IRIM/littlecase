import {useEffect,useState} from 'react'
import {api,copyText,size,stamp,type Item,type Notice,type Stored} from '../api'
import {Detail,PlainFile} from '../Detail'
import type {Drafts} from '../Interaction'
import {Actions,Icon,label,preview,thumbnail,RoomDialog} from './RoomActions'
import {picture,Picture} from './Picture'

export type Selection={id:string;images:Item[];initial?:Item}
type Props={selection:Selection;close:()=>void;revision:number;drafts:Drafts;message:string;notice:Notice}

// Reuse passive native media controls. Never interpret uploaded markup as an application document.
function FileBody({file,notice}:{file:Stored;notice:Notice}){
  const src=preview(file)
  // Read a complete small text file only after the user requests a copy.
  async function copy(){
    try{
      const response=await fetch(src,{redirect:'error'})
      if(!response.ok)throw new Error()
      await copyText(await response.text(),notice)
    }catch{notice('无法读取原件')}
  }
  if(file.state!=='ready')return <p>{file.state==='expired'?'文件已过期':'原件不可用'}</p>
  return <>
    <p className="lw-small">{size(file.bytes)} · {stamp(file.expires)} 到期</p>
    {file.mime.startsWith('audio/')?<audio src={src} controls preload="metadata"/>:
      file.mime.startsWith('video/')?<video src={src} controls preload="metadata"/>:
      file.mime==='text/plain'?<>
        <PlainFile url={src}/>
        {file.bytes>131072&&<small>仅预览前 128 KiB</small>}
        {file.bytes<=100000&&<button className="lw-mini" {...label('复制文字')} onClick={copy}><Icon name="copy"/></button>}
      </>:<p className="lw-small">此格式请下载后查看</p>}
  </>
}

// Open live details for text, notifications and Agent interactions. Gallery changes stay in the reader.
export function Reader({selection,close,revision,drafts,message,notice}:Props){
  const [item,show]=useState(selection.initial)
  const [error,fail]=useState('')
  const [serial,reload]=useState(0)
  const [attached,attach]=useState<Item>()
  useEffect(()=>{
    let active=true
    if(!selection.initial)api<Item>('items/'+selection.id).then(next=>{
      if(active){show(next);fail('')}
    }).catch(e=>{if(active)fail(e.message)})
    return ()=>{active=false}
  },[selection,revision,serial])
  if(attached)return <Picture key={attached.id} item={attached} images={[attached]} move={attach} close={()=>attach(undefined)} message={message} notice={notice}/>
  if(item&&picture(item))return <Picture key={item.id} item={item} images={selection.images.length?selection.images:[item]}
    move={show} close={close} notice={notice} message={message}/>
  // Route embedded attachments through the same controls, preserving the Agent draft.
  function attachment(file:Stored){
    const row={...item!,id:file.id,file,title:file.name,type:'file' as const,text:undefined}
    return <div className="lw-attachment">
      <div className="lw-tools"><Actions item={row} notice={notice}/></div>
      {picture(row)?<button className="lw-preview" {...label('预览 '+file.name)} onClick={()=>attach(row)}><img loading="lazy" decoding="async" fetchPriority="low" alt={file.name} src={thumbnail(file)}/></button>:
        <FileBody file={file} notice={notice}/>}
    </div>
  }
  return <RoomDialog title={item?.file?.name||(item?.type==='text'?'文字':'详情')} message={message} close={close}
    tools={item&&<Actions item={item} notice={notice}/>}>
    {error?<p role="alert">{error}</p>:!item?<p>正在读取…</p>:
      item.category==='agents'?<Detail key={item.id} item={item} notice={notice} drafts={drafts} attachment={attachment} reload={()=>reload(n=>n+1)}/>:
      <>
        <p className="lw-small">{item.source} · {stamp(item.created)}</p>
        {item.file?<FileBody file={item.file} notice={notice}/>:<pre>{item.text}</pre>}
      </>}
  </RoomDialog>
}
