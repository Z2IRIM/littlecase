import { useState,useRef,useEffect } from 'react'
import type { Chart } from './api'

const views={line:'折线图',bar:'柱状图',table:'表格'}
const palette=['var(--uk)','var(--de)','var(--teal)','var(--grape)','var(--bad)','var(--dim)','var(--orange)','var(--ink)']

// Use the same values in both plots, including true zero, negatives and missing samples.
function Graph({chart,bars}:{chart:Chart;bars:boolean}) {
  const canvas=useRef<HTMLDivElement>(null)
  const [width,setWidth]=useState(300)
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWidth(Math.max(200,entry.contentRect.width)))
    observer.observe(canvas.current!)
    return ()=>observer.disconnect()
  },[])
  const {series,labels}=chart
  const values=series.flatMap(s=>s.values.filter(n=>n!==null))
  const min=Math.min(...values,0)
  const max=Math.max(...values,0)
  const step=(max-min||1)/4
  const scale=10**Math.floor(Math.log10(step))
  const interval=([1,2,2.5,5,10].find(x=>x*scale>=step)??10)*scale
  const low=Math.floor(min/interval)
  const high=Math.max(low+1,Math.ceil(max/interval))
  const left=30
  const span=width-left-(bars?8:32)
  const slot=span/(bars?labels.length:Math.max(labels.length-1,1))
  const x=(i:number)=>left+(labels.length===1?span/2:slot*(bars?i+.5:i))
  const y=(v:number)=>134-124*((v/interval-low)/(high-low))
  const group=slot*.72/series.length
  const stride=Math.max(1,Math.ceil(46/slot))
  return <div className="lc-graph" ref={canvas}>
    <svg role="img" aria-label={chart.title+'，完整数据见表格'} viewBox={'0 0 '+width+' 160'}>
      {Array.from({length:high-low+1},(_,i)=>{
        const n=(low+i)*interval
        return <g key={i}>
          <line x1={left} x2={width-10} y1={y(n)} y2={y(n)} stroke="var(--rule)" strokeDasharray={n?'3 4':undefined}/>
          <text x={left-6} y={y(n)+4} textAnchor="end" fontSize="11" fill="var(--dim)">{Number(n.toPrecision(3))}</text>
        </g>
      })}
      {labels.map((s,i)=>i%stride===0 && <text key={i} x={x(i)} y="154" fontSize="11" textAnchor="middle" fill="var(--dim)">
        {s.length>6?s.slice(0,5)+'…':s}</text>)}
      {series.map(({name,values},k)=><g key={k} fill={palette[k]}>
        {!bars && <path d={values.map((v,i)=>v===null?'':((i===0||values[i-1]===null)?'M':'L')+x(i)+' '+y(v)).join(' ')}
          fill="none" stroke={palette[k]} strokeWidth="2.4"/>}
        {values.map((v,i)=>{
          if(v===null)return null
          const xx=x(i),yy=y(v)
          return <g key={i}><title>{labels[i]} · {name} {v} {chart.unit}</title>
            {bars ? <rect x={xx+group*(k-series.length/2+.04)} y={Math.min(yy,y(0))} width={group*.92} height={Math.abs(y(0)-yy)} rx={Math.min(2,group*.1)}/> :
              <g stroke="var(--paper)" strokeWidth="1.2">
                {k%2?<rect x={xx-3} y={yy-3} width="6" height="6"/>:<circle cx={xx} cy={yy} r="3.5"/>}
              </g>}
            {!bars && i===labels.length-1 && series.length<=2 && String(v).length<=4 &&
              <text x={xx+8} y={yy+(k?-3:5)} fontSize="11">{v}</text>}
          </g>
        })}
      </g>)}
    </svg>
  </div>
}

// Switching the presentation is local and must never submit an interaction.
export function ChartView({chart}:{chart:Chart}) {
  const [style,set]=useState(chart.style)
  return <figure className="lc-plot">
    <div className="lc-line">
      <h3>{chart.title}（{chart.unit}）</h3>
      <div className="lc-switch">
        {(Object.keys(views) as (keyof typeof views)[]).map(k=><button key={k} aria-pressed={style===k} onClick={()=>set(k)}>{views[k]}</button>)}
      </div>
    </div>
    <div className="lc-legend">{chart.series.map((s,k)=><span key={k}>
      <svg width="9" height="9" fill={palette[k]} aria-hidden="true">{k%2?<rect x="1" y="1" width="7" height="7"/>:<circle cx="4.5" cy="4.5" r="4"/>}</svg>{s.name}
    </span>)}<time>{chart.range}</time></div>
    {style==='table'?<div className="table-scroll"><table className="lc-table">
      <thead><tr><th>项目</th>{chart.series.map((s,k)=><th key={k}>{s.name}</th>)}</tr></thead>
      <tbody>{chart.labels.map((s,i)=><tr key={i}><th scope="row">{s}</th>
        {chart.series.map((serie,k)=><td key={k}>{serie.values[i]??'—'}</td>)}</tr>)}</tbody>
    </table></div>:<Graph chart={chart} bars={style==='bar'}/>}
  </figure>
}
