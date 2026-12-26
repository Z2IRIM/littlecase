import { createServer } from 'node:https'
import { readFileSync, existsSync, lstatSync, realpathSync } from 'node:fs'
import { join,extname } from 'node:path'
import { webRoot,openStore } from './data.mjs'
import { authenticate, pair, invite, revoke, cancelInvitation } from './devices.mjs'
import { key,Fault,readJson,requireThat } from './input.mjs'
import { Thumbnails } from './thumbnails.mjs'
import { cleanup,download,thumbnail,upload,uploadReceipt } from './files.mjs'
import { session,detail,prior,sendText,list,updatePolicy } from './inbox.mjs'
import { connections } from './events.mjs'
import { exclusive } from './maintenance.mjs'
import * as interaction from './agents.mjs'
import { configurePush,dispatcher } from './push.mjs'
import { clientUpdate } from './updates.mjs'

const headers = {
  'Cache-Control':'private, no-store',
  'Strict-Transport-Security':'max-age=31536000',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Referrer-Policy':'no-referrer',
  'Cross-Origin-Resource-Policy':'same-origin',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:"
}

// Serve the bundled application only. Private uploads are never static resources.
function assets(res,path) {
  const name = path==='/' ? 'index.html' : path.slice(1)
  requireThat(/^(index\.html|assets\/[\w.-]+\.(js|css))$/.test(name),'页面不存在',404)
  const file = join(webRoot,name)
  requireThat(existsSync(file) && lstatSync(file).isFile() && realpathSync(file)===file,'请先构建 Web 应用',404)
  res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[extname(file)]+'; charset=utf-8')
  res.end(readFileSync(file))
}

// Prevent anonymous pairing floods without storing supplied codes or emitting source addresses.
function throttle() {
  const recent = new Map()
  return req => {
    const now = Date.now()
    for (const [k,v] of recent) if (v.until<=now) recent.delete(k)
    const address = req.socket.remoteAddress
    const bucket = recent.get(address) ?? {until:now+60000,count:0}
    requireThat(++bucket.count<=12 && recent.size<4096,'配对请求过于频繁，请稍后再试',429)
    recent.set(address,bucket)
  }
}

// The VPS serves the native API. Browser assets and browser sessions require explicit opt-in.
function routes(store,origin,live,agents,push,web) {
  const {db} = store
  const checkPair = throttle()
  return async (req,res) => {
    requireThat(req.headers.host===origin.host && req.url.startsWith('/'),'实例地址不匹配',421)
    const url = new URL(req.url,origin)
    requireThat(url.origin===origin.origin,'请求来源无效',403)
    const path = url.pathname
    const method = req.method
    if (!path.startsWith('/api/')) {
      if (!web) {
        res.writeHead(404,{'Content-Length':'0'})
        res.end()
        return
      }
      requireThat(method==='GET','页面不存在',404)
      return assets(res,path)
    }
    const verb = method+' '+path.slice(4)
    const from = req.headers.origin
    if (from || req.headers['sec-fetch-site']==='cross-site') requireThat(from===origin.origin,'请求来源无效',403)
    if (verb==='POST /pair') {
      checkPair(req)
      const body = await readJson(req)
      requireThat(body?.kind==='web' ? web && from===origin.origin : !from,'请使用对应的设备入口',403)
      return pair(db,res,body)
    }
    requireThat(web || req.headers.authorization,'请重新连接设备',401)
    const actor = authenticate(db,req,res)
    live.watch(actor,res)
    if (!req.headers.authorization && method!=='GET') requireThat(from===origin.origin,'请从本站操作',403)
    actor.context = ''
    if (verb==='GET /connection') return {id:actor.id,name:actor.name,tool:actor.tool}
    if (actor.tool) {
      requireThat(agents && path.startsWith('/api/tool/'),'工具无法访问此内容',403)
      return agents.tool(store,actor,req,verb)
    }
    if (verb==='GET /session') return session(db,actor)
    if (verb==='GET /events') return live.subscribe(req,res,url)
    if (verb==='POST /invitations') return invite(db,actor.id)
    if (method==='DELETE' && path.startsWith('/api/invitations/')) return cancelInvitation(db,actor,path.slice('/api/invitations/'.length))
    if (verb==='POST /files') return upload(store,actor,req)
    if (method==='GET') {
      if (path.startsWith('/api/updates/ios/') || path.startsWith('/api/updates/windows/')) return clientUpdate(req,res,path)
      const match = /^\/api\/files\/([^/]+)\/(preview|content|thumbnail)$/.exec(path)
      if (match?.[2]==='thumbnail') return thumbnail(store,req,res,match[1],actor)
      if (match) return download(store,req,res,match[1],match[2]==='preview')
      if (path.startsWith('/api/items/')) return detail(db,path.slice(11))
      if (path.startsWith('/api/operations/')) {
        const op = key(path.slice(16))
        return { saved:uploadReceipt(db,actor,op) ?? prior(db,actor,op) ?? null }
      }
    }
    if (['POST','PUT','DELETE'].includes(method)) {
      const body = method==='DELETE' ? null : await readJson(req)
      authenticate(db,req,res)
      if (verb==='PUT /notifications') {
        requireThat(req.headers.authorization,'请在设备端设置提醒',403)
        return configurePush(db,actor,body,Boolean(push))
      }
      if (verb==='POST /query') return list(db,body)
      if (verb==='POST /texts') return sendText(db,actor,body)
      if (verb==='PUT /file-policy') return updatePolicy(db,body,actor.name)
      if (method==='DELETE' && path.startsWith('/api/devices/')) {
        revoke(db,key(path.slice(13)),actor.name)
        return { disconnected:true }
      }
      if (agents && path.startsWith('/api/requests/')) return agents.owner(store,actor,verb,body)
    }
    throw new Fault(404,'接口不存在')
  }
}

// Limit public error information and close connections carrying incomplete request bodies.
function reply(res,status,result) {
  if (res.destroyed) return
  if (res.headersSent) { res.destroy(); return }
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  const body = JSON.stringify(result)
  if (status===413 && !res.req.complete) {
    // Flush the error before closing TLS while the peer may still be sending.
    res.write(body)
    const timer = setTimeout(()=>res.end(),2000)
    res.once('close',()=>clearTimeout(timer))
    res.req.once('end',()=>{
      clearTimeout(timer)
      if (!res.writableEnded) res.end()
    })
    res.req.resume()
  } else res.end(body)
}

// One HTTPS service owns file publication, expiry sweeps and live stream invalidation.
export function application(config,agents=interaction) {
  const origin = new URL(config.origin)
  requireThat(origin.protocol==='https:' && origin.href===origin.origin+'/','请指定 HTTPS 服务根地址')
  const store = openStore(config.data)
  const lock = exclusive(store.root)
  store.thumbnails = new Thumbnails()
  const live = connections(store.db)
  const notifications=dispatcher(store.db,config.push,config.publisher)
  const route = routes(store,origin,live,agents,config.push,config.web===true)
  const server = createServer({key:config.key,cert:config.cert,minVersion:'TLSv1.2',requestTimeout:0},async(req,res)=>{
    for (const [name,value] of Object.entries(headers)) res.setHeader(name,value)
    req.setTimeout(120000,()=>req.destroy())
    try {
      const result = await route(req,res)
      if (result !== undefined) reply(res,200,result)
    } catch (error) {
      if (!req.complete) res.shouldKeepAlive = false
      if (error instanceof Fault) reply(res,error.status,{message:error.message})
      else if (error.code==='ENOSPC') reply(res,507,{message:'服务器存储空间不足'})
      else {
        if (!req.destroyed) console.warn('请求未完成',error.code ?? 'unexpected')
        reply(res,500,{message:'请求未完成，请核对状态'})
      }
    }
  })
  cleanup(store,true)
  const poll = setInterval(()=>{live.sync();notifications.poll()},500)
  const sweep = setInterval(()=>cleanup(store),15000)
  server.once('close',()=>{
    clearInterval(poll)
    clearInterval(sweep)
    notifications.close()
    store.db.close()
    lock.close()
  })
  return { server, store }
}
