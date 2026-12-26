import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {size,stamp,type Item,type Notice} from '../api'
import {Actions,Icon,label,preview,RoomDialog} from './RoomActions'

type Props={item:Item;images:Item[];move:(item:Item)=>void;close:()=>void;notice:Notice;message:string}

// Only passive image formats that the service marked ready enter the gallery.
export function picture(item:Item){
  return item.file?.state==='ready'&&item.file.mime.startsWith('image/')
}

// Measure both axes, including the real viewport after DPI, work-area or caption changes.
export function Picture({item,images,move,close,notice,message}:Props){
  const file=item.file!
  const view=useRef<HTMLDivElement>(null)
  const img=useRef<HTMLImageElement>(null)
  const sample=useRef<HTMLCanvasElement>(null)
  const start=useRef<{x:number;y:number;left:number;top:number;blank:boolean}|undefined>(undefined)
  const anchor=useRef<{x:number;y:number;fx:number;fy:number;from?:DOMRect}|undefined>(undefined)
  const closing=useRef(false)
  const [natural,measure]=useState({w:0,h:0})
  const [fit,resize]=useState(1)
  const [zoom,setZoom]=useState<number>()
  const [error,fail]=useState(false)
  const scale=Math.max(fit,zoom??fit)
  const index=images.findIndex(x=>x.id===item.id)
  const width=natural.w*scale,height=natural.h*scale
  // Anchor wheel zoom at the pointer; toolbar and keyboard zoom preserve the viewport center.
  function change(ratio:number,pointer?:{clientX:number;clientY:number}){
    const el=view.current,image=img.current
    if(!el||!image||!natural.w)return
    const next=Math.min(4,Math.max(fit,scale*ratio))
    if(next===scale)return
    const bounds=el.getBoundingClientRect()
    const x=pointer?pointer.clientX-bounds.left:bounds.width/2
    const y=pointer?pointer.clientY-bounds.top:bounds.height/2
    const fx=(x+el.scrollLeft-image.offsetLeft)/width
    const fy=(y+el.scrollTop-image.offsetTop)/height
    anchor.current={x,y,fx,fy,from:pointer?undefined:image.getBoundingClientRect()}
    setZoom(next<=fit?undefined:next)
  }
  // Bind the transition to this file in the visible pane.
  function visibleSample(){
    return Array.from(document.querySelectorAll<HTMLImageElement>('.lw-work img[data-file]'))
      .find(el=>el.dataset.file===file.id&&el.clientWidth)
  }
  // Reuse already displayed pixels while the original streams, without a second request.
  useLayoutEffect(()=>{
    const canvas=sample.current,thumb=visibleSample()
    if(!canvas||!thumb||!thumb.complete||!thumb.naturalWidth||file.expires<=Date.now())return
    const ratio=Math.min(1,600/Math.max(thumb.naturalWidth,thumb.naturalHeight))
    canvas.width=Math.max(1,Math.round(thumb.naturalWidth*ratio))
    canvas.height=Math.max(1,Math.round(thumb.naturalHeight*ratio))
    canvas.getContext('2d')?.drawImage(thumb,0,0,canvas.width,canvas.height)
  },[file.id])
  // Animate between the selected thumbnail and its fitted image only while both are visible.
  function fly(back:boolean){
    const image=img.current
    const thumb=visibleSample()
    if(!image||!thumb||matchMedia('(prefers-reduced-motion: reduce)').matches)return
    const small=thumb.getBoundingClientRect(),large=image.getBoundingClientRect()
    const area=thumb.closest('.lw-stream,.lw-results')?.getBoundingClientRect()
    if(!area||small.top<area.top||small.bottom>area.bottom||!large.width)return
    const origin={transform:between(small,large),opacity:.55,borderRadius:'18px'}
    const end={transform:'none',opacity:1,borderRadius:'0px'}
    const el=view.current!
    el.style.overflow='visible'
    const animation=image.animate(back?[end,origin]:[origin,end],{duration:back?180:245,easing:'cubic-bezier(.2,.76,.2,1)'})
    animation.onfinish=()=>{el.style.overflow='';if(back)close()}
    animation.oncancel=()=>{el.style.overflow=''}
    return animation
  }
  // Avoid animating a panned image across the panel on dismissal.
  function dismiss(){
    if(closing.current)return
    if(scale>fit||!fly(true))close()
    else closing.current=true
  }
  useLayoutEffect(()=>{
    if(!natural.w)return
    const frame=requestAnimationFrame(()=>fly(false))
    return ()=>cancelAnimationFrame(frame)
  },[natural])
  // Stop at the first and last loaded pictures, without wrapping.
  function step(delta:number){
    if(images[index+delta])move(images[index+delta])
  }
  useLayoutEffect(()=>{
    if(!natural.w)return
    const el=view.current!
    const update=()=>resize(Math.min(1,el.clientWidth/natural.w,el.clientHeight/natural.h))
    const observer=new ResizeObserver(update)
    observer.observe(el)
    update()
    return ()=>observer.disconnect()
  },[natural])
  useLayoutEffect(()=>{
    const el=view.current!
    const a=anchor.current
    anchor.current=undefined
    el.scrollLeft=a?a.fx*width-a.x:(el.scrollWidth-el.clientWidth)/2
    el.scrollTop=a?a.fy*height-a.y:(el.scrollHeight-el.clientHeight)/2
    if(a?.from&&img.current&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      const image=img.current
      image.animate([{transform:between(a.from,image.getBoundingClientRect())},{transform:'none'}],
        {duration:165,easing:'ease-out'})
    }
  },[width,height])
  useEffect(()=>{
    const el=view.current!
    // Consume native scrolling once so wheel gestures cannot also scroll the zoomed image.
    function wheel(e:WheelEvent){
      if(!e.deltaY)return
      e.preventDefault()
      change(e.deltaY<0?1.2:1/1.2,e)
    }
    el.addEventListener('wheel',wheel,{passive:false})
    // Route gallery shortcuts while the image dialog owns focus.
    function key(e:KeyboardEvent){
      if(e.key==='ArrowLeft')step(-1)
      else if(e.key==='ArrowRight')step(1)
      else if(e.key==='+'||e.key==='=')change(1.25)
      else if(e.key==='-')change(.8)
      else if(e.key==='0')change(fit/scale)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown',key)
    return ()=>{
      el.removeEventListener('wheel',wheel)
      window.removeEventListener('keydown',key)
    }
  })
  return <RoomDialog viewer title={file.name} tools={<Actions item={item} notice={notice}/>} message={message} close={dismiss}>
    <div className="lw-frame"
      onPointerDown={e=>{
        start.current=undefined
        if(e.button!==0||!e.isPrimary||(e.target as Element).closest('button'))return
        const el=view.current!
        start.current={x:e.clientX,y:e.clientY,left:el.scrollLeft,top:el.scrollTop,blank:e.target!==img.current}
        if(e.target===img.current)img.current?.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e=>{
        const p=start.current
        if(!p)return
        if(p.blank){
          if(Math.hypot(e.clientX-p.x,e.clientY-p.y)>5)start.current=undefined
        }else view.current?.scrollTo(p.left+p.x-e.clientX,p.top+p.y-e.clientY)
      }}
      onPointerUp={()=>{if(!start.current?.blank)start.current=undefined}}
      onPointerCancel={()=>{start.current=undefined}}
      onClick={e=>{
        const p=start.current
        start.current=undefined
        if(p?.blank&&Math.hypot(e.clientX-p.x,e.clientY-p.y)<=5&&!(e.target as Element).closest('img,canvas,button'))dismiss()
      }}>
      {images.length>1&&<button className="lw-nav" {...label('上一张')} disabled={index<=0} onClick={()=>step(-1)}><Icon name="prev"/></button>}
      <div className="lw-vport" ref={view}>
        {!error&&!natural.w&&file.thumbnail&&<canvas ref={sample} width={0} height={0} aria-hidden="true"
          style={{margin:'auto',maxWidth:'100%',maxHeight:'100%',objectFit:'contain'}}/>}
        {error?<div className="lw-empty">无法预览，请检查文件状态或下载原件</div>:
          <img className={'lw-original'+(scale>fit?' lw-large':'')} ref={img} draggable={false} fetchPriority="high" src={preview(file)} alt={file.name}
            style={natural.w?{width,height}:{display:'none'}} onError={()=>fail(true)} onDoubleClick={()=>change(scale>fit?fit/scale:fit===1?2:1/scale)}
            onLoad={e=>measure({w:e.currentTarget.naturalWidth,h:e.currentTarget.naturalHeight})}/>}
      </div>
      {images.length>1&&<button className="lw-nav" {...label('下一张')} disabled={index>=images.length-1} onClick={()=>step(1)}><Icon name="next"/></button>}
    </div>
    <div className="lw-caption">{index+1} / {images.length}　·　{natural.w>0&&natural.w+' × '+natural.h+'　·　'}{size(file.bytes)}　·　{item.source}　·　{stamp(file.expires)} 到期</div>
    <div className="lw-zoom">
      <button className="lw-tool" {...label('缩小')} disabled={scale<=fit} onClick={()=>change(.8)}><Icon name="minus"/></button>
      <output aria-label="缩放比例">{natural.w?Math.max(1,Math.round(scale*100))+'%':'—'}</output>
      <button className="lw-tool" {...label('放大')} disabled={scale>=4||!natural.w} onClick={()=>change(1.25)}><Icon name="plus"/></button>
      <button className="lw-tool" data-do="fit" {...label('适应窗口')} aria-pressed={scale===fit} onClick={()=>change(fit/scale)}><Icon name="fit"/></button>
      <button className="lw-tool" data-do="actual" {...label('原始大小')} aria-pressed={scale===1&&fit<1} onClick={()=>change(1/scale)}><Icon name="original"/></button>
    </div>
  </RoomDialog>
}

// Map one centered image rectangle to another without distorting the original.
function between(from:DOMRect,to:DOMRect){
  const x=from.left-to.left+(from.width-to.width)/2
  const y=from.top-to.top+(from.height-to.height)/2
  return 'translate('+x+'px,'+y+'px) scale('+Math.min(from.width/to.width,from.height/to.height)+')'
}
