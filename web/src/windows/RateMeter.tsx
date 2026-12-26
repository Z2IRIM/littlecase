import {useEffect,useState} from 'react'
import {size} from '../api'
import {Icon,label,RoomDialog} from './RoomActions'
import './rates.css'

type Direction='up'|'down'
type Job={direction:Direction;id:string;name:string;fileId?:string;operation?:string;total:number;bytes:number;speed:number}
export type Rates={live?:Record<Direction,number>;history:Array<Record<Direction|'age',number>>;jobs:Job[]}
const directions:Direction[]=['up','down']
const names={up:'上传',down:'下载'}

// Refresh on stream changes or when reopening the tray. Older hosts only support polling.
export function useRates(){
  const [rates,show]=useState<Rates>({history:[],jobs:[]})
  useEffect(()=>{
    const host=window.littlecase
    if(!host?.rates)return
    let closed=false,busy=false,queued=false
    // Keep a final wake-up if the transfer finishes during a bridge round trip.
    async function read(){
      if(closed||document.hidden||!host?.rates)return
      if(busy){queued=true;return}
      busy=true
      queued=false
      try{
        const snapshot=await host.rates()
        if(!closed)show(snapshot)
      }catch{/* Ignore a closing or unavailable bridge. */}
      finally{
        busy=false
        if(queued)void read()
      }
    }
    const unsubscribe=host.onRatesChanged?.(read)
    const onShow=host.onPanelShow?.(read)
    const timer=unsubscribe?undefined:setInterval(read,750)
    void read()
    document.addEventListener('visibilitychange',read)
    return ()=>{
      closed=true
      unsubscribe?.()
      onShow?.()
      clearInterval(timer)
      document.removeEventListener('visibilitychange',read)
    }
  },[])
  return rates
}

// Match the service's decimal MB quota, including during very slow transfers.
function rate(bytes:number){
  if(bytes>=1e9)return [+(bytes/1e9).toFixed(2),'GB/s']
  if(bytes>=1e6)return [+(bytes/1e6).toFixed(bytes>=1e8?0:bytes>=1e7?1:2),'MB/s']
  if(bytes>0&&bytes<1000)return [Math.round(bytes),'B/s']
  return [Math.round(bytes/1000),'KB/s']
}

// Use a shared scale for both directions and leave the unused early interval empty.
function Graph({history}:Rates){
  const peak=Math.max(0,...history.flatMap(p=>[p.up,p.down]))
  const quantum=peak>1e6?1e6:peak>1e5?1e5:peak>1000?1000:100
  const top=Math.max(1,Math.ceil(peak/quantum)*quantum)
  return <>
    <div className="lw-scale"><span>{peak>0&&rate(top).join(' ')}</span>近 30 秒</div>
    <svg className="lw-graph" role="img" aria-label="最近 30 秒上传和下载曲线" viewBox="0 0 300 100" preserveAspectRatio="none">
      {directions.map(dir=>{
        const points=history.map(p=>({x:300-Math.min(p.age,30)*10,y:100-p[dir]/top*100}))
        const last=points.at(-1)
        if(!last||!history.some(p=>p[dir]))return null
        const path='M'+points.map(p=>p.x+','+p.y).join(' L')
        return <g key={dir} data-speed={dir}>
          <path d={path+' V100 H'+points[0].x+' Z'} fill="currentColor" opacity=".075"/>
          <path d={path} fill="none" stroke="currentColor" strokeWidth="1.9" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
          <circle cx={last.x} cy={last.y} r="3" fill="currentColor"/>
        </g>
      })}
    </svg>
    <div className="lw-scale">30 秒前<span>现在</span></div>
  </>
}

// Avoid an invented ETA when the stream is stalled or waiting for its receipt.
function remaining(job:Job){
  if(!job.total)return ''
  if(job.bytes>=job.total)return '等待确认'
  if(!job.speed)return '等待传输'
  const seconds=Math.ceil((job.total-job.bytes)/job.speed)
  return '约剩 '+(seconds>=60?Math.floor(seconds/60)+' 分 ':'')+(seconds%60?seconds%60+' 秒':'')
}

// Use both an arrow and text so the two series remain distinguishable without color.
function Reading({rates,dir,compact=false}:{rates:Rates;dir:Direction;compact?:boolean}){
  const last=rates.history.at(-1)
  const speed=rates.live?.[dir]??(last&&last.age<2?last[dir]:0)
  if(compact&&!speed&&!rates.jobs.some(job=>job.direction===dir))return null
  const [value,unit]=rate(speed)
  return <span data-speed={dir} className="lw-reading">
    <span><Icon name="arrow"/>{!compact&&names[dir]}</span><b>{value}</b><small>{unit}</small>
  </span>
}

// Collapse to one waveform at rest. Completed short transfers remain visible in the history.
export function RateButton({rates,open}:{rates:Rates;open:()=>void}){
  return <button className="lw-meter" {...label('传输速率')} onClick={open}>
    {directions.map(dir=><Reading key={dir} rates={rates} dir={dir} compact/>)}
    <Icon name="wave"/>
  </button>
}

// Detail is a local snapshot, with no request to a speed-test service.
export function RatePanel({rates,close}:{rates:Rates;close:()=>void}){
  return <RoomDialog title="传输速率" close={close} message="">
    <div className="lw-rates">
      <div className="lw-values">{directions.map(dir=><Reading key={dir} rates={rates} dir={dir}/>)}</div>
      <Graph {...rates}/>
      <h3>{rates.jobs.length?'正在传输 · '+rates.jobs.length:'暂无传输'}</h3>
      {rates.jobs.map(job=>{
        const percent=job.total?Math.min(100,Math.floor(job.bytes/job.total*100)):0
        return <div className="lw-speed-job" key={job.id} data-speed={job.direction}>
          <div><Icon name="arrow"/><strong title={job.name}>{job.name}</strong><span>{job.total?percent+'%':names[job.direction]}</span></div>
          <progress aria-label={names[job.direction]+job.name} max={100} value={job.total?percent:undefined}/>
          <div><small>{size(job.bytes)}{job.total?' / '+size(job.total):''}</small><small>{remaining(job)}</small></div>
        </div>
      })}
    </div>
  </RoomDialog>
}
