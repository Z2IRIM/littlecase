import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { getCACertificates,setDefaultCACertificates } from 'node:tls'
import { connect,connection,PairingError } from '../plugin/vault.mjs'
import { InboxCache } from './inbox-cache.mjs'
import { meter,receiveFile,receiveThumbnail,sendFile } from './transfer-stream.mjs'

export const root='littlecase://app/'
export const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/
const paths=/^\/api\/(?:session|events|query|files|texts|invitations(?:\/[a-f0-9]{64})?|file-policy|devices\/[a-f0-9-]+|operations\/[a-f0-9-]+|items\/[a-f0-9-]+|requests\/[a-f0-9-]+\/responses|files\/[a-f0-9-]+\/(?:preview|thumbnail))$/
const csp="default-src 'none'; base-uri 'none'; connect-src 'self'; img-src 'self' blob:; media-src 'self'; style-src 'self'; script-src 'self'; form-action 'none'; frame-ancestors 'none'"
let owner,cacheRoot,cache,sessionSerial=0

// Reset local private state before replacing a device. Only Windows enables persistent caching.
function changeOwner(next){
  sessionSerial++
  meter.clear()
  void cache?.clear()
  owner=next
  cache=cacheRoot&&owner?new InboxCache(cacheRoot,owner):undefined
}

// Trust the OS and bundled roots. Keep standard certificate and host-name verification enabled.
export function trustSystem(directory) {
  setDefaultCACertificates([...getCACertificates('default'),...getCACertificates('system')])
  cacheRoot=directory
  try { changeOwner(connection('owner')) } catch { changeOwner(null) }
}

// Never give renderer JavaScript a raw device credential.
export function instance() {return owner?.origin??''}

// The private management view needs only a local device reference.
export function deviceId() {return owner?.device.id}

// Both pairing entry points use the system vault and the same verified HTTPS transport.
export async function pairHere(origin,name,code) {
  await connect(origin,name,code)
  try { changeOwner(connection('owner')) }
  catch { throw new PairingError('服务已授权，但本机无法读取凭据。请检查系统凭据存储。') }
  return owner.device
}

// Keep all authenticated requests on the paired origin and forbid server redirects.
export async function fetchOwner(path,options={}) {
  if(!owner) return Response.json({message:'请先连接设备'},{status:401})
  const headers=new Headers(options.headers)
  headers.set('Authorization','Bearer '+owner.token)
  const current=owner
  const response=await fetch(current.origin+path,{...options,headers,redirect:'error'})
  if(response.status===401 && owner===current)changeOwner(null)
  return response
}

// Bind a delayed cache read to the original pairing, never to a later session.
export async function downloadFile(id,path,options={}){
  const current=owner
  if(!cache||!uuid.test(id))return fetchOwner(path,options)
  return receiveFile(cache,id,options,request=>{
    if(!current||current!==owner)throw new Error('连接已变更')
    return fetchOwner(path,request)
  })
}

// Only the canonical empty query can use the revision-checked first page.
async function inboxResponse(pathname,search,request,headers){
  const {method,signal}=request
  const path=pathname+search
  const current=owner,local=cache
  const send=body=>fetchOwner(path,{method,headers,signal,...(body?{body,duplex:'half'}:{})})
  const sample=pathname.match(/^\/api\/files\/([a-f0-9-]+)\/thumbnail$/)
  if(sample&&method==='GET'&&uuid.test(sample[1])){
    const id=sample[1]
    const result=await receiveThumbnail(local,id,signal,options=>{
      if(!current||current!==owner)throw new Error('连接已变更')
      return fetchOwner(path,options)
    })
    if(![404,415].includes(result.status))return result
    await result.body?.cancel()
    if(current!==owner)throw new Error('连接已变更')
    return downloadFile(id,'/api/files/'+id+'/preview',{signal})
  }
  if(!local)return send(request.body)
  const file=pathname.match(/^\/api\/files\/([a-f0-9-]+)\/preview$/)
  if(file&&method==='GET')return downloadFile(file[1],path,{method,headers,signal})
  const query=pathname==='/api/query'&&method==='POST'
  const session=pathname==='/api/session'&&method==='GET'
  const serial=session?++sessionSerial:sessionSerial
  const upload=pathname==='/api/files'&&method==='POST'&&request.body
  // Forward only the native HTTP body's length. The renderer's progress hint is not authoritative.
  const length=request.headers.get('content-length')
  if(upload&&length&&/^\d+$/.test(length)&&Number.isSafeInteger(Number(length)))headers.set('content-length',length)
  let first=false
  if(query&&!search){
    const filters=await request.clone().json().catch(()=>null)
    first=!!filters&&typeof filters==='object'&&!Array.isArray(filters)&&Object.entries(filters)
      .every(([key,value])=>['source','category','type','query'].includes(key)&&value==='')
    if(first){
      const hit=await local.page()
      if(hit&&current===owner)return Response.json(hit)
    }
    if(current!==owner)throw new Error('连接已变更')
  }
  const result=upload?await sendFile(request,send):await send(request.body)
  if(result.status===200&&(query||session||upload||pathname.startsWith('/api/items/'))){
    const data=await result.clone().json().catch(()=>null)
    if(data&&current===owner){
      if(session&&serial===sessionSerial&&data.id===current.device.id)local.session(data)
      else if(first)await local.storePage(data)
      else if(query)for(const item of data.items)local.observe(item)
      else if(!session)local.observe(data)
    }
  }
  return result
}

// Serve only bundled HTML and Vite assets. The server cannot replace the desktop shell.
function asset(path) {
  const name=path==='/'?'index.html':path.slice(1)
  if(!/^(index\.html|assets\/[\w.-]+\.(js|css))$/.test(name))return new Response(null,{status:404})
  const body=readFileSync(new URL('../web/dist/'+name,import.meta.url))
  const type={'.html':'text/html','.js':'text/javascript','.css':'text/css'}[extname(name)]
  return new Response(body,{headers:{'Content-Type':type+'; charset=utf-8','Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff'}})
}

// Classify local network errors without revealing hostnames, certificates or raw exceptions.
export function connectionMessage(error) {
  if(error instanceof PairingError)return error.message
  const code=error?.cause?.code ?? error?.code ?? ''
  if(['ENOTFOUND','EAI_AGAIN'].includes(code))return '无法解析服务域名，请核对域名和 DNS。'
  if(/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code))
    return 'HTTPS 证书或安全连接验证失败，请检查域名、证书和系统时间。'
  if(error?.name==='TimeoutError'||/TIMEOUT|ETIMEDOUT/.test(code))
    return '连接超时，请检查网络和服务状态。若正在配对，请先核对设备授权记录。'
  if(code==='ECONNREFUSED')return '服务器拒绝连接，请核对服务端口和运行状态。'
  return '连接中断，请检查网络和服务状态。'
}

// Forward only the public owner contract, with no cookies, arbitrary upstream headers or external navigation.
export async function route(request) {
  try {
    if(!request.url.startsWith(root))return new Response(null,{status:403})
    const {pathname,search}=new URL(request.url)
    if(!pathname.startsWith('/api/')) return asset(pathname)
    const method=request.method
    if(pathname==='/api/pair' && method==='POST'){
      if(owner)return Response.json({message:'本机已有收件箱授权，请先核对连接状态。'},{status:409})
      const {origin,name,code}=await request.json()
      return Response.json({device:await pairHere(origin,name,code)})
    }
    if(!paths.test(pathname) || !['GET','POST','PUT','DELETE'].includes(method))return new Response(null,{status:403})
    const headers=new Headers()
    for(const name of ['content-type','x-file-name','x-operation','range','last-event-id']){
      const value=request.headers.get(name)
      if(value)headers.set(name,value)
    }
    const response=await inboxResponse(pathname,search,request,headers)
    const keep=new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
    for(const name of ['content-type','content-range','accept-ranges','content-disposition','content-security-policy']){
      const value=response.headers.get(name)
      if(value)keep.set(name,value)
    }
    // Preserve byte counts on identity file streams so the local client can detect truncation.
    const length=response.headers.get('content-length')
    if(pathname.startsWith('/api/files/')&&response.ok&&!response.headers.has('content-encoding')&&
       length&&/^\d+$/.test(length))keep.set('content-length',length)
    return new Response(response.body,{status:response.status,headers:keep})
  } catch (error) {
    return Response.json({message:connectionMessage(error)},{status:error instanceof PairingError?400:503})
  }
}
