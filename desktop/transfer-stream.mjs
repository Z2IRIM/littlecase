import { TransferMeter } from './transfer-meter.mjs'
import { finished } from 'node:stream/promises'

export const meter=new TransferMeter()
const reserve=40*1024**2
let retained=0
const filling=new WeakMap()

// Keep stream backpressure and cancellation intact. Never retain an incomplete cache entry.
function measured(body,job,capacity=0,store){
  const reader=body.getReader()
  let buffer=capacity>0&&capacity+retained<=reserve?Buffer.allocUnsafe(capacity):null
  if(buffer)retained+=capacity
  let used=0,finished=false
  // Release both bookkeeping and any temporary copy on every terminal path.
  function finish(){
    if(finished)return
    finished=true
    job.finish()
    if(buffer)retained-=capacity
    buffer=null
  }
  return new ReadableStream({
    async pull(controller){
      try{
        const {value,done}=await reader.read()
        if(finished)return
        if(done){
          job.finish()
          if(buffer&&used===capacity)await store(buffer)
          if(!finished)controller.close()
          finish()
          return
        }
        job.add(value.byteLength)
        used+=value.byteLength
        if(buffer&&used<=capacity)buffer.set(value,used-value.byteLength)
        controller.enqueue(value)
      }catch(error){
        finish()
        controller.error(error)
      }
    },
    cancel(reason){
      finish()
      return reader.cancel(reason)
    }
  })
}

// Sample the body consumed by the upstream fetch rather than local XHR progress events.
export async function sendFile(request,send){
  let name='文件'
  try{name=decodeURIComponent(request.headers.get('x-file-name')||name)}catch{/* Server validates the name. */}
  const length=Number(request.headers.get('x-littlecase-size')||request.headers.get('content-length'))
  const job=meter.start('up',name,Number.isSafeInteger(length)&&length>0?length:0,undefined,request.headers.get('x-operation'))
  try{return await send(measured(request.body,job))}
  finally{job.finish()}
}

// Coordinate only full reads of the same authenticated descriptor. Each caller still
// authorizes its own preview/save request, including after a cancellation or failed fill.
export async function receiveFile(cache,id,options,send){
  const file=cache?.file(id)
  const headers=new Headers(options.headers)
  if(headers.has('range')||!cache?.eligible(file))return requestFile(cache,id,file,options,headers,send)
  const bytes=await cache.original(file)
  if(bytes)return requestFile(cache,id,file,options,headers,send,bytes)
  const pending=filling.get(file)
  if(pending){
    await pending
    options.signal?.throwIfAborted()
    return receiveFile(cache,id,options,send)
  }
  const response=requestFile(cache,id,file,options,headers,send)
  // The stream closes only after the atomic cache write. Never share a response body.
  const settled=response.then(result=>{
    if(result.status===200&&result.body)return finished(result.body,{cleanup:true})
  }).catch(()=>{}).finally(()=>filling.delete(file))
  filling.set(file,settled)
  return response
}

// Preview and explicit save may reuse the same bytes, but never the other's response headers.
async function requestFile(cache,id,file,options,headers,send,bytes){
  const partial=headers.has('range')
  if(bytes)headers.set('range','bytes=0-0')
  const response=await send({...options,headers})
  if([404,410].includes(response.status))cache?.forget(id)
  if(!response.ok||!response.body)return response
  if(bytes&&response.status===206){
    const first=await response.arrayBuffer()
    if(first.byteLength!==1||response.headers.get('content-range')!=='bytes 0-0/'+bytes.length||
       !cache.eligible(file)||new Uint8Array(first)[0]!==bytes[0]){
      cache.forget(id)
      throw new Error('无法核对原件')
    }
    const restored=new Headers(response.headers)
    restored.delete('content-range')
    restored.set('content-length',String(bytes.length))
    return new Response(bytes,{headers:restored})
  }
  const length=Number(response.headers.get('content-length'))
  const total=Number.isSafeInteger(length)&&length>0?length:0
  const capacity=response.status===200&&!partial&&cache?.eligible(file)&&file.bytes===total?total:0
  const job=meter.start('down',file?.name||'文件',total,id)
  const stream=measured(response.body,job,capacity,data=>cache.store(file,data))
  return new Response(stream,{status:response.status,headers:response.headers})
}

const queue=[]
let activeSamples=0

// Limit automatic reads through the end of each body. Explicit opens and saves bypass this queue.
function releaseSample(){
  const next=queue.shift()
  if(next)next()
  else activeSamples--
}

// Discard stale scrolling requests before opening another connection.
async function reserveSample(signal){
  signal?.throwIfAborted()
  if(activeSamples<2){activeSamples++;return}
  await new Promise((resolve,reject)=>{
    const grant=()=>{signal?.removeEventListener('abort',abort);resolve()}
    const abort=()=>{queue.splice(queue.indexOf(grant),1);reject(signal.reason)}
    queue.push(grant)
    signal?.addEventListener('abort',abort,{once:true})
  })
}

// Revalidate a separately encrypted derivative without advertising it as an original.
export async function receiveThumbnail(cache,id,signal,send){
  await reserveSample(signal)
  let streaming=false
  try{
    const file=cache?.file(id)
    const bytes=await cache?.sample(file)
    signal?.throwIfAborted()
    const tag='W/"thumb-v1-'+id+'"'
    const response=await send({headers:bytes?{'If-None-Match':tag}:{},signal})
    if(response.status===410)cache?.forget(id)
    if(response.status===304){
      if(!bytes||response.headers.get('etag')!==tag||!cache.canSample(file))throw new Error('无法核对缩略图')
      return new Response(bytes,{headers:{'Content-Type':'image/webp','Content-Length':String(bytes.length)}})
    }
    if(!response.ok)return response
    const length=Number(response.headers.get('content-length'))
    if(response.status!==200||!response.body||response.headers.get('content-type')!=='image/webp'||
       !Number.isSafeInteger(length)||length<=0||length>128*1024){
      await response.body?.cancel()
      throw new Error('缩略图无效')
    }
    const job=meter.start('down',file?.name||'缩略图',length)
    const retain=cache?.canSample(file)&&response.headers.get('etag')===tag
    const stream=measured(response.body,job,retain?length:0,data=>cache.storeSample(file,data))
    const result=new Response(stream,{headers:response.headers})
    streaming=true
    void finished(stream,{cleanup:true}).then(releaseSample,releaseSample)
    return result
  }finally{
    if(!streaming)releaseSample()
  }
}
