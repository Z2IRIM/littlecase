import {useEffect,useState} from 'react'
import {size} from '../api'
import {Icon,label,RoomDialog} from './RoomActions'
import './rates.css'

type Direction='up'|'down'
type Job={direction:Direction;id:string;name:string;fileId?:string;operation?:string;total:number;bytes:number;speed:number}
export type Rates={live?:Record<Direction,number>;history:Array<Record<Direction|'age',number>>;jobs:Job[]}
const directions:Direction[]=['up','down']
const names={up:'上传',down:'下载'}
const rateUnits=['B/s','KB/s','MB/s','GB/s','TB/s','PB/s','EB/s']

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

// Promote before rounding to 1000 and keep at most three digits, including decimals.
function rate(bytes:number):[number,string]{
  if(bytes<0.5)return [0,'KB/s']
  let unit=0,divisor=1
  while(unit<rateUnits.length-1&&bytes>=999.5*divisor){
    divisor*=1000
    unit++
  }
  let scale=1
  if(unit>0&&bytes<100*divisor){
    scale=bytes<10*divisor?100:10
  }
  return [Math.round(bytes/(divisor/scale))/scale,rateUnits[unit]]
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
  const [value,unit]=rate(speed)
  return <span data-speed={dir} className="lw-reading">
    {!compact&&<span><Icon name="arrow"/>{names[dir]}</span>}
    <b>{value}</b><small>{unit}</small>
    {compact&&<Icon name="arrow"/>}
  </span>
}

// The two fixed rows remain mounted even when neither direction has traffic.
export function RateButton({rates,open}:{rates:Rates;open:()=>void}){
  return <button className="lw-meter" {...label('传输速率')} onClick={open}>
    {directions.map(dir=><Reading key={dir} rates={rates} dir={dir} compact/>)}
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
