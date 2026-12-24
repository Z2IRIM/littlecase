import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { getCACertificates,setDefaultCACertificates } from 'node:tls'
import { connect,connection } from '../plugin/vault.mjs'

export const root='littlecase://app/'
export const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/
const paths=/^\/api\/(?:session|events|query|files|texts|invitations|file-policy|devices\/[a-f0-9-]+|operations\/[a-f0-9-]+|items\/[a-f0-9-]+|requests\/[a-f0-9-]+\/responses|files\/[a-f0-9-]+\/preview)$/
const csp="default-src 'none'; base-uri 'none'; connect-src 'self'; img-src 'self' blob:; media-src 'self'; style-src 'self'; script-src 'self'; form-action 'none'; frame-ancestors 'none'"
let owner

// Trust the OS and bundled roots. Keep standard certificate and host-name verification enabled.
export function trustSystem() {
  setDefaultCACertificates([...getCACertificates('default'),...getCACertificates('system')])
  try { owner=connection('owner') } catch { owner=null }
}

// Never give renderer JavaScript a raw device credential.
export function instance() {return owner?.origin??''}

// Keep all authenticated requests on the paired origin and forbid server redirects.
export async function fetchOwner(path,options={}) {
  if(!owner) return Response.json({message:'请先连接设备'},{status:401})
  const headers=new Headers(options.headers)
  headers.set('Authorization','Bearer '+owner.token)
  return fetch(owner.origin+path,{...options,headers,redirect:'error'})
}

// Serve only bundled HTML and Vite assets. The server cannot replace the desktop shell.
function asset(path) {
  const name=path==='/'?'index.html':path.slice(1)
  if(!/^(index\.html|assets\/[\w.-]+\.(js|css))$/.test(name))return new Response(null,{status:404})
  const body=readFileSync(new URL('../web/dist/'+name,import.meta.url))
  const type={'.html':'text/html','.js':'text/javascript','.css':'text/css'}[extname(name)]
  return new Response(body,{headers:{'Content-Type':type+'; charset=utf-8','Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff'}})
}

// Forward only the public owner contract, with no cookies, arbitrary upstream headers or external navigation.
export async function route(request) {
  try {
    if(!request.url.startsWith(root))return new Response(null,{status:403})
    const {pathname,search}=new URL(request.url)
    if(!pathname.startsWith('/api/')) return asset(pathname)
    const method=request.method
    if(pathname==='/api/pair' && method==='POST'){
      const {origin,name,code}=await request.json()
      await connect(origin,name,code)
      owner=connection('owner')
      return Response.json({device:owner.device})
    }
    if(!paths.test(pathname) || !['GET','POST','PUT','DELETE'].includes(method))return new Response(null,{status:403})
    const headers=new Headers()
    for(const name of ['content-type','x-file-name','x-operation','range','last-event-id']){
      const value=request.headers.get(name)
      if(value)headers.set(name,value)
    }
    const response=await fetchOwner(pathname+search,{
      method,headers,signal:request.signal,...(request.body?{body:request.body,duplex:'half'}:{})
    })
    if(response.status===401)owner=null
    const keep=new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
    for(const name of ['content-type','content-range','accept-ranges','content-disposition','content-security-policy']){
      const value=response.headers.get(name)
      if(value)keep.set(name,value)
    }
    return new Response(response.body,{status:response.status,headers:keep})
  } catch {
    return Response.json({message:'无法连接，请检查服务地址、证书或配对码'},{status:503})
  }
}
