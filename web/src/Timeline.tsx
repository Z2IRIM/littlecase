import { useEffect,useRef,useState } from 'react'
import { api,types,shortTime,size,type Item,type Page,type Filters } from './api'
import { mark } from './marks'

const tabs=[['','全部'],['file','文件'],['text','剪贴板'],['agents','Agents']]
const empty={category:'',source:'',type:'',query:''}

// Keep the active page range stable as new messages arrive; reconcile all visible rows by id.
export function useTimeline(revision:number,mode:'split'|'feed'|'paused'='split') {
  const [filters,set]=useState<Filters>(empty)
  const [page,show]=useState<Page>()
  const [pages,count]=useState(1)
  const [error,fail]=useState('')
  const [loading,loadingSet]=useState(false)
  const [selected,pick]=useState('')
  const [open,expand]=useState(false)
  const [item,display]=useState<Item>()
  const [detailError,detailFail]=useState('')
  const [refresh,bump]=useState(0)
  const side=useRef<HTMLElement>(null)
  const view=useRef<HTMLElement>(null)
  const lastScroll=useRef(0)
  const [hasNew,flag]=useState(false)
  const previous=useRef(0)
  const direct=useRef('')
  useEffect(()=>mode==='split'?window.littlecase?.onOpen(id=>{
    direct.current=id
    pick(id)
    expand(true)
    bump(n=>n+1)
  }):undefined,[mode])
  function filter(key:Partial<Filters>) {
    direct.current=''
    set({...filters,...key})
    count(1)
    show(undefined)
    expand(false)
    pick('')
    if (side.current) side.current.scrollTop=0
    previous.current=0
    flag(false)
  }
  useEffect(()=>{
    if(mode==='paused')return
    let cancelled=false
    loadingSet(true)
    const timer=setTimeout(async()=>{
      try {
        const result=await api<Page>('query',filters)
        for(let i=1;i<pages && result.next && !cancelled;i++) {
          const more=await api<Page>('query',{...filters,before:result.next,anchor:result.anchor})
          result.items.push(...more.items)
          result.next=more.next
        }
        if(cancelled)return
        if(previous.current && previous.current!==result.anchor && ((side.current?.scrollTop||0)>100 || lastScroll.current>100)) flag(true)
        previous.current=result.anchor
        show(result)
        if(mode==='split')pick(old=>direct.current || (result.items.some(x=>x.id===old) || (old && result.next) ? old : result.items[0]?.id || ''))
        if (!result.total && !direct.current) expand(false)
        fail('')
      } catch(e){ if(!cancelled) fail((e as Error).message) }
      finally {if(!cancelled) loadingSet(false)}
    },filters.query ? 150:0)
    return ()=>{cancelled=true;clearTimeout(timer)}
  },[filters,pages,revision,refresh,mode])
  useEffect(()=>{
    let cancelled=false
    detailFail('')
    if (selected) api<Item>('items/'+selected).then(x=>{
      if (!cancelled) display(x)
    }).catch(e=>{if(!cancelled){display(undefined);detailFail(e.message)}})
    else display(undefined)
    return ()=>{cancelled=true}
  },[selected,revision,refresh])
  function select(id:string) {
    direct.current=''
    lastScroll.current=side.current?.scrollTop||0
    expand(true)
    pick(id)
    if(view.current) view.current.scrollTop=0
  }
  function back(){
    direct.current=''
    expand(false)
    requestAnimationFrame(()=>{
      if (side.current) side.current.scrollTop=lastScroll.current
      lastScroll.current=0
    })
  }
  return {filters,filter,page,selected,select,open,back,item:item?.id===selected?item:undefined,detailError,error,
    more:()=>count(n=>n+1),reload:()=>bump(n=>n+1),loading,side,view,hasNew,flag}
}

// Describe files and request status without relying on a color or an icon alone.
function summary(row:Item) {
  if(row.file) return row.file.state==='expired'?'已过期':row.file.state==='missing'?'原件缺失':size(row.file.bytes)
  const status=row.status==='submitted'?' · 已提交':row.status==='received'?' · 已送达':row.status==='cancelled'?' · 已撤销':''
  return types[row.type]+(row.attachments?.length?' · '+row.attachments.length+' 个附件':'')+status
}

// Each category always occupies one quarter of the search rail, including narrow screens.
export function Timeline({model:m}:{model:ReturnType<typeof useTimeline>}) {
  const [expanded,toggle]=useState(false)
  const [composing,compose]=useState(false)
  const [search,type]=useState('')
  const {filters:f,page}=m
  const active=!!(f.query || f.source || f.type)
  return <>
    <div className="lc-find" role="search" aria-label="搜索收件箱">
      <label className="lc-search">{mark('search')}
        <input type="search" placeholder="搜索收件箱" aria-label="搜索收件箱" autoComplete="off" value={search}
          onCompositionStart={()=>compose(true)}
          onCompositionEnd={e=>{compose(false);m.filter({query:e.currentTarget.value})}}
          onChange={e=>{type(e.target.value);if(!composing)m.filter({query:e.target.value})}}/>
      </label>
      <button className="lc-filter" aria-expanded={expanded} data-active={Boolean(f.source||f.type)} onClick={()=>toggle(!expanded)}>{mark('filter')}筛选</button>
    </div>
    <div id="lc-conditions" hidden={!expanded}>
      <label>来源<select value={f.source} onChange={e=>m.filter({source:e.target.value})}>
        <option value="">全部来源</option>
        {[...new Set([...(page?.sources||[]),f.source])].filter(Boolean).map(s=><option key={s}>{s}</option>)}
      </select></label>
      <label>类型<select value={f.type} onChange={e=>m.filter({type:e.target.value})}>
        <option value="">全部类型</option>
        {Object.entries(types).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select></label>
    </div>
    <nav className="lc-tabs" aria-label="收件箱分类">
      {tabs.map(([key,title])=><button key={key} aria-pressed={f.category===key} onClick={()=>m.filter({category:key})}><span>{title}</span></button>)}
    </nav>
    {active && <div className="lc-summary"><span aria-live="polite">{[f.source,types[f.type as keyof typeof types],page?page.total+' 条结果':'查询中…'].filter(Boolean).join(' · ')}</span>
      <button onClick={()=>{type('');m.filter({...empty,category:f.category})}}>清除条件</button></div>}
    {m.hasNew && <button className="jump" onClick={()=>{m.side.current?.scrollTo(0,0);m.flag(false)}}>回到最新内容</button>}
    {m.error && <div className="lc-error">{m.error} <button onClick={m.reload}>重试</button></div>}
    <div className="lc-list">
      {page?.items.map(row=>{
        const file=row.file
        const kind=file?.state==='expired'?'expired':file && /\.(zip|rar|7z)$/i.test(file.name)?'archive':row.type
        return <button className="lc-row" key={row.id} aria-pressed={m.selected===row.id} onClick={()=>m.select(row.id)}>
          <span className="lc-icon" data-kind={kind}>
            {file?.state==='ready' && file.mime.startsWith('image/') ?
              <img alt="" loading="lazy" src={'/api/files/'+file.id+'/preview'}/> : mark(kind==='expired'?'file':kind)}
          </span>
          <span className="lc-info"><strong>{row.title}</strong><time>{shortTime(row.created)}</time>
            <small>{row.source} · {summary(row)}</small></span>
        </button>
      })}
    </div>
    {!m.error && !page?.items.length && <div className="lc-empty">{mark('inbox')}{m.loading?'正在读取…':active?'没有匹配的内容':'暂无内容'}</div>}
    {page?.next && <button className="lc-plain load" onClick={m.more} disabled={m.loading}>{m.loading?'读取中…':'加载更多'}</button>}
  </>
}
