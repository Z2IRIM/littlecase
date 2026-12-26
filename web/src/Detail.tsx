import { useEffect,useState,type ReactNode } from 'react'
import { copyText,disconnected,types,stamp,shortTime,size,type Stored,type Item,type Notice } from './api'
import { mark } from './marks'
import { ChartView } from './ChartView'
import { Interaction,type Drafts } from './Interaction'

// Refresh preview status independently of the full feed. Never interpret uploaded text as markup.
export function PlainFile({url}:{url:string}) {
  const [preview,set]=useState('读取中…')
  useEffect(()=>{
    const abort=new AbortController()
    fetch(url,{signal:abort.signal,headers:{Range:'bytes=0-131071'}}).then(async response=>{
      if(!response.ok) throw new Error()
      const text=await response.text()
      if(!abort.signal.aborted)set(text)
    }).catch(()=>{if(!abort.signal.aborted)set('无法预览，请下载原件')})
    return ()=>abort.abort()
  },[url])
  return <pre className="lc-message">{preview}</pre>
}

// Only open server-classified passive formats; every retrieval rechecks device and expiry.
export function FileView({file}:{file:Stored}) {
  const [zoom,toggle]=useState(false)
  const [error,warn]=useState('')
  const [busy,saving]=useState(false)
  const path='/api/files/'+file.id
  const src=path+'/preview'
  // Small downloads can surface server errors inline. Larger transfers stream via the native manager.
  async function download() {
    warn('')
    saving(true)
    try {
      if(window.littlecase) {
        const state=await window.littlecase.save(file.id,file.name)
        if(state==='saved') warn('已保存')
        else if(state!=='cancelled') warn('未完成保存，请检查文件状态和本机空间')
        return
      }
      const response=await fetch(path+'/content',{redirect:'error'})
      if(response.status===401)disconnected()
      if(!response.ok)throw new Error('原件不可用，请检查到期时间和连接状态')
      const blob=await response.blob()
      if(blob.size!==file.bytes)throw new Error('下载未完成')
      const link=document.createElement('a')
      link.href=URL.createObjectURL(blob)
      link.download=file.name
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    } catch(e){warn((e as Error).message)}
    finally {saving(false)}
  }
  return <section className="file-view">
    <p>{size(file.bytes)} · {file.state==='expired'?'已过期':'到期时间'} {stamp(file.expires)}</p>
    {file.state!=='ready'?<div className="lc-note">{file.state==='expired'?'文件已过期，无法下载。':'原件不可用。'}</div>:
      <>
        {file.mime.startsWith('image/') ?
          <button className="lc-landscape" aria-label={zoom?'还原图片':'放大图片'} aria-pressed={zoom} onClick={()=>toggle(!zoom)}>
            <img src={src} alt={file.name}/>
          </button> :
          file.mime.startsWith('audio/')?<audio src={src} controls preload="metadata"/>:
          file.mime.startsWith('video/')?<video src={src} controls preload="metadata"/>:
          file.mime==='text/plain'?<>
            <PlainFile url={src}/>{file.bytes>131072 && <small>仅预览前 128 KiB</small>}</>:
          file.mime==='application/pdf' && !window.littlecase?<a className="lc-outline" href={src} target="_blank" rel="noreferrer">打开 PDF</a>:
          <div className="lc-note">此格式请下载后查看</div>}
        {error && <div role="status" className={error==='已保存'?'lc-small':'lc-error'}>{error}</div>}
        <div className="lc-actions">{window.littlecase || file.bytes<=8_000_000 ?
          <button disabled={busy} className="lc-blue" onClick={download}>{busy?'下载中…':'下载原件'}</button> :
          <a className="lc-blue" href={path+'/content'} download={file.name}>下载原件</a>}</div>
      </>}
  </section>
}

// Keep the title, sender and acknowledgement separate from the submitted data.
export function Detail({item,notice,drafts,reload,attachment}:{item:Item;notice:Notice;drafts:Drafts;reload:()=>void;attachment?:(file:Stored)=>ReactNode}) {
  const [opened,expand]=useState('')
  return <article className="lc-detail">
    <div className="lc-source">
      {mark(item.category==='agents'?'agent':'devices')}<strong>{item.source}</strong>
      {[item.project,item.task].filter(Boolean).map((s,i)=><span key={i}>/　{s}</span>)}
      <time title={stamp(item.created)}>· {shortTime(item.created)}</time>
      <span className="lc-flag lc-type">{types[item.type]}</span>
    </div>
    <h1>{item.title}</h1>
    {item.category==='agents' && <>
      {item.text && <p className="agent-text">{item.text}</p>}
      {item.chart && <ChartView chart={item.chart}/>}
      {item.fields && <Interaction item={item} drafts={drafts} reload={reload}/>}
      {item.type==='report' && <>
        <h3 className="lc-subtitle">已验证</h3>
        {item.verified?.length?item.verified.map((s,i)=><p key={i}>{s}</p>):<p>未提供</p>}
        <h3 className="lc-subtitle">未验证</h3>
        {item.unverified?.length?item.unverified.map((s,i)=><p key={i}>{s}</p>):<p>未提供</p>}
      </>}
      {!!item.attachments?.length && <>
        <h3 className="lc-subtitle">附件</h3>
        {item.attachments.map((a,i)=><div key={i}>
          <button className="lc-attachment" disabled={a.state!=='ready'} aria-expanded={a.id===opened}
            onClick={()=>expand(a.id && opened!==a.id?a.id:'')}>
            {mark('file')}{a.name}<span className="lc-small">{a.state==='ready'?size(a.bytes):a.state==='expired'?'已过期':'附件缺失'}</span>
          </button>
          {a.id && opened===a.id && (attachment?attachment(a):<FileView file={a}/>)}
        </div>)}
      </>}
    </>}
    {item.file && <FileView file={item.file}/>}
    {item.type==='text' && <><pre className="lc-message">{item.text}</pre>
      <div className="lc-actions"><button className="lc-blue" onClick={()=>copyText(item.text!,notice)}>{mark('text')}复制</button></div></>}
  </article>
}
