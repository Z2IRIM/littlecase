import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {pipeline} from 'node:stream/promises'
import {route,root} from '../transport.mjs'

// Keep upload, download and SSE streams out of the UI event loop. Only this WebView
// receives an ephemeral request header; never place it in a URL, cookie or page script.
export async function listen(){
  const secret=randomBytes(32).toString('hex')
  const server=createServer({maxHeaderSize:16384},(req,res)=>{
    const host='127.0.0.1:'+server.address().port
    if(req.headers.host!==host||req.headers['x-lc-window']!==secret||
      (req.headers.origin&&req.headers.origin!=='http://'+host)||
      !req.url.startsWith('/api/')||!['GET','POST','PUT','DELETE'].includes(req.method)){
      res.writeHead(403,{Connection:'close'}).end()
      return
    }
    void forward(req,res)
  })
  server.requestTimeout=0
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return {port:server.address().port,secret}
}

// Preserve the existing path, method, redirect, cache and upstream authorization checks.
async function forward(req,res){
  const abort=new AbortController()
  res.on('close',()=>{if(!res.writableFinished)abort.abort()})
  try{
    const headers=new Headers()
    for(const name of ['content-type','x-file-name','x-operation','last-event-id','range','content-length']){
      if(req.headers[name])headers.set(name,req.headers[name])
    }
    const request=new Request(root+req.url.slice(1),{
      method:req.method,headers,signal:abort.signal,
      ...(['POST','PUT','DELETE'].includes(req.method)?{body:req,duplex:'half'}:{})
    })
    if(!new URL(request.url).pathname.startsWith('/api/'))return res.writeHead(403).end()
    const response=await route(request)
    res.writeHead(response.status,{'Cache-Control':'no-store',...Object.fromEntries(response.headers)})
    res.flushHeaders()
    if(response.body)await pipeline(response.body,res,{signal:abort.signal})
    else res.end()
  }catch{
    if(!res.headersSent)res.writeHead(502).end()
    else res.destroy()
  }
}
