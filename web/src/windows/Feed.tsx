import {Fragment,useLayoutEffect,useRef,useState} from 'react'
import {types,size,stamp,type Item,type Notice,type Session} from '../api'
import {useTimeline} from '../Timeline'
import {Actions,Icon,label,thumbnail} from './RoomActions'
import {Avatar} from './Preferences'

export type Inspect=(item:Item,items:Item[])=>void
type FeedProps={revision:number;inspect:Inspect;notice:Notice}
const tabs=[['','全部','grid'],['file','文件','doc'],['text','剪贴板','clip'],['agents','Agents','agent']]

// Group by the reader's local date.
function day(ms:number){
  const date=new Date(ms),yesterday=new Date()
  yesterday.setDate(yesterday.getDate()-1)
  if(date.toDateString()===new Date().toDateString())return '今天'
  if(date.toDateString()===yesterday.toDateString())return '昨天'
  return date.toLocaleDateString('zh-CN')
}

// Icon hints do not establish sender identity.
function device(item:Item){
  if(item.category==='agents')return 'agent'
  if(/mac/i.test(item.source))return 'mac'
  return /iphone|ipad|手机|android/i.test(item.source)?'phone':'pc'
}

// Keep the filename and download action on one hover surface with distinct hit targets.
function Entry({item,history,open,notice}:{item:Item;history?:boolean;open:()=>void;notice:Notice}){
  const file=item.file
  const image=file?.state==='ready'&&file.mime.startsWith('image/')
  const agent=item.category==='agents'
  const ext=file?.name?.match(/\.([a-z0-9]{1,5})$/i)?.[1].toUpperCase()||'文件'
  const status=item.status&&({submitted:'已提交',received:'已送达',cancelled:'已撤销',open:'待回复'})[item.status]
  const detail=file?(file.state==='ready'?size(file.bytes)+' · '+ext:file.state==='expired'?'已过期':'原件缺失'):
    [types[item.type],status].filter(Boolean).join(' · ')
  const picture=image&&<img data-file={file.id} loading="lazy" decoding="async" fetchPriority="low" src={thumbnail(file)} alt={file.name} draggable={false}/>
  if(history||(!image&&item.type!=='text'))return <div className={history?'lw-hline':'lw-bubble lw-file'}>
    <button className="lw-open" onClick={open} {...label(item.title)}>
      <span className={'lw-badge '+(agent?'lw-bot':file?(ext==='PDF'?'lw-pdf':''):'lw-note')}>
        {picture||(file?ext:<Icon name={agent?'agent':'clip'}/>)}
      </span>
      <span className="lw-info"><strong>{item.title}</strong><small>{history&&item.source+' · '}{detail}</small></span>
    </button>
    {history&&<time title={stamp(item.created)}>{new Date(item.created).toTimeString().slice(0,5)}</time>}
    <div className="lw-tools"><Actions item={item} notice={notice} round={!history}/></div>
  </div>
  return <>
    <button className={image?'lw-preview':'lw-bubble'} onClick={open} aria-label={image?'预览 '+item.title:'查看文字'}>
      {picture||<span className="lw-snippet">{item.summary||item.title}</span>}
    </button>
    <div className="lw-tools"><Actions item={item} notice={notice}/></div>
  </>
}

// Query failures remain retryable without clearing the last successful page.
function Paging({model:m,room=false}:{model:ReturnType<typeof useTimeline>;room?:boolean}){
  if(m.error)return <div className="lw-empty">{m.error}<button className="lw-mini" {...label('重试')} onClick={m.reload}><Icon name="retry"/></button></div>
  if(!m.page?.items.length)return <div className="lw-empty">{!m.page?'正在读取…':room?'暂无消息':'暂无记录'}</div>
  return m.page.next?<button className={'lw-more lw-mini'+(room?'':' lw-invert')} disabled={m.loading}
    {...label(room?'加载更早消息':'加载更多')} onClick={m.more}><Icon name="arrow"/></button>:null
}

// Follow arrivals and late image loads only from the bottom. Leave older reading positions anchored.
export function Feed({session,revision,inspect,notice,avatar,choose}:{session:Session;avatar?:string;choose:()=>void}&FeedProps){
  const model=useTimeline(revision,'feed')
  const items=model.page?.items.slice().reverse()||[]
  const stream=useRef<HTMLDivElement>(null)
  const follow=useRef(true)
  const [jump,setJump]=useState(false)
  useLayoutEffect(()=>{
    const el=stream.current!
    const observer=new ResizeObserver(()=>{if(follow.current)el.scrollTop=el.scrollHeight})
    observer.observe(el)
    observer.observe(el.firstElementChild!)
    return ()=>observer.disconnect()
  },[])
  useLayoutEffect(()=>{
    const el=stream.current!
    if(follow.current)el.scrollTop=el.scrollHeight
  },[model.page])
  return <div className="lw-feed">
    <div className="lw-stream" aria-label="消息记录" ref={stream} onScroll={e=>{
      const el=e.currentTarget
      follow.current=el.scrollHeight-el.clientHeight-el.scrollTop<38
      setJump(!follow.current)
    }}>
      <div className="lw-log">
        <Paging model={model} room/>
        {items.map((item,i)=>{
          const prev=items[i-1]
          const own=item.category!=='agents'&&item.deviceId===session.id
          const group=prev&&prev.source===item.source&&prev.deviceId===item.deviceId&&
            (prev.category==='agents')===(item.category==='agents')&&Math.floor(prev.created/60000)===Math.floor(item.created/60000)
          const duplicate=item.deviceId&&session.devices.filter(d=>d.name===item.source).length>1
          const time=<time title={stamp(item.created)}>{new Date(item.created).toTimeString().slice(0,5)}</time>
          return <Fragment key={item.id}>
            {(!prev||day(item.created)!==day(prev.created))&&<div className="lw-day">{day(item.created)}</div>}
            <div className={'lw-row'+(own?' lw-local':'')+(group?' lw-group':'')}>
              {avatar&&(own?<button className="lw-avatar-btn" onClick={choose} {...label('更换本机头像')}><Avatar name={avatar}/></button>:
                <span className={'lw-av lw-'+device(item)}><Icon name={device(item)}/></span>)}
              <div className="lw-thread">
                {!own&&!group&&<div className="lw-label"><strong>{item.source}{duplicate&&' · '+item.deviceId?.slice(-5)}</strong>{time}</div>}
                <div className="lw-message"><Entry item={item} open={()=>inspect(item,items)} notice={notice}/></div>
                {own&&time}
              </div>
            </div>
          </Fragment>
        })}
      </div>
    </div>
    {jump&&<button className="lw-jump lw-invert lw-secondary" {...label('回到最新消息')} onClick={()=>{
      follow.current=true
      stream.current!.scrollTop=stream.current!.scrollHeight
    }}><Icon name="arrow"/></button>}
  </div>
}

// Search the full history independently of room's page range.
export function History({revision,inspect,notice,active:visible}:FeedProps&{active:boolean}){
  const model=useTimeline(revision,visible?'feed':'paused')
  const {page,filters:f,filter}=model
  const [expanded,toggle]=useState(false)
  const [text,edit]=useState('')
  const composing=useRef(false)
  const active=!!(f.source||f.type||f.query)
  const items=page?.items||[]
  return <>
    <div className="lw-query" role="search">
      <div className="lw-search"><Icon name="find"/>
        <input type="search" placeholder="搜索历史" aria-label="搜索历史" autoComplete="off" maxLength={512}
          onCompositionStart={()=>{composing.current=true}}
          onCompositionEnd={e=>{composing.current=false;filter({query:e.currentTarget.value})}}
          value={text} onChange={e=>{edit(e.target.value);if(!composing.current)filter({query:e.target.value})}}/>
        <button {...label('筛选')} className={f.source||f.type?'lw-active':''} aria-expanded={expanded} onClick={()=>toggle(!expanded)}><Icon name="filter"/></button>
      </div>
      {expanded&&<div className="lw-filters">
        <select aria-label="来源" value={f.source} onChange={e=>filter({source:e.target.value})}><option value="">全部来源</option>
          {[...new Set([...(page?.sources||[]),f.source])].filter(Boolean).map(s=><option key={s}>{s}</option>)}</select>
        <select aria-label="类型" value={f.type} onChange={e=>filter({type:e.target.value})}><option value="">全部类型</option>
          {Object.entries(types).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
      </div>}
      {active&&<div className="lw-count"><span aria-live="polite">{[f.source,types[f.type as keyof typeof types],page?page.total+' 条结果':'查询中…'].filter(Boolean).join(' · ')}</span>
        <button {...label('清除条件')} onClick={()=>{edit('');filter({source:'',type:'',query:''})}}><Icon name="x"/></button></div>}
      <nav className="lw-tabs" aria-label="分类">
        {tabs.map(([category,name,icon])=><button key={category} {...label(name)} aria-pressed={f.category===category} onClick={()=>filter({category})}><Icon name={icon}/></button>)}
        <i style={{transform:'translateX('+tabs.findIndex(t=>t[0]===f.category)*100+'%)'}}/>
      </nav>
    </div>
    <section ref={model.side} className="lw-results" aria-label="历史记录"><div>
      {items.map((item,i)=><Fragment key={item.id}>
        {(!i||day(items[i-1].created)!==day(item.created))&&<h3 className="lw-group-title">{day(item.created)}</h3>}
        <Entry item={item} history open={()=>inspect(item,items)} notice={notice}/>
      </Fragment>)}
      <Paging model={model}/>
    </div></section>
  </>
}
