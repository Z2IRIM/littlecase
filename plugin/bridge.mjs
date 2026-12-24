import { createHmac,randomUUID,randomBytes } from 'node:crypto'
import { basename,isAbsolute,join,relative,resolve,parse,sep } from 'node:path'
import { homedir } from 'node:os'
import { open,realpath,lstat } from 'node:fs/promises'
import { connection } from './vault.mjs'
import { tools } from './schema.mjs'

const instance=randomBytes(32).toString('hex')
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const codex=process.argv.includes('--codex')
const dedicated=process.argv.includes('--one-task-per-process')

// Bind the task from trusted host metadata, never from the model-visible schema.
function channel(host,meta) {
  const id=codex && typeof meta?.threadId==='string' && uuid.test(meta.threadId) ? meta.threadId : null
  const scoped=Boolean(id || dedicated)
  const tag=createHmac('sha256',host.token).update(id?'codex:'+id:'process:'+instance).digest('base64url')
  const headers={
    Authorization:'Bearer '+host.token,'X-LC-Context':tag,
    'X-LC-Scope':scoped?'bound':'send','X-LC-Source':codex?'Codex':'MCP'
  }
  // Use strict HTTPS without redirects. Never echo HTTP bodies on adapter failure.
  async function call(path,body,extra) {
    const file=Boolean(extra)
    const response=await fetch(host.origin+'/api/tool/'+path,{
      method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(file?1800000:45000),
      headers:{...headers,...(extra||{'Content-Type':'application/json'})},
      ...(file?{body,duplex:'half'}:{body:JSON.stringify(body)})
    })
    if(!response.ok)throw new ToolError(({401:'设备连接已失效',403:'此任务没有访问权限',409:'请求已被处理',413:'文件或内容超过上限',422:'请检查工具字段、选项与文件名',507:'实例存储空间不足'})[response.status]||'服务未完成操作')
    return response.json()
  }
  // Reconcile only with the original operation. Never resend blindly on timeout.
  async function save(path,op,body,extra) {
    try {return await call(path,body,extra)}
    catch(error) {
      if(error instanceof ToolError)throw error
      const result=await call('operations/'+op)
      if(result.saved)return result.saved
      throw error
    }
  }
  return {scoped,call,save}
}

class ToolError extends Error {}

// Refuse absolute, hidden, credential, linked or traversal paths and non-file devices.
async function sendFile(client,input) {
  if(typeof input!=='string' || !input || isAbsolute(input) || input.length>2048 ||
    input.split(/[\\/]/).some(s=>!s || s.startsWith('.') || /[:\0]/.test(s)) ||
    /\.(key|pem|p12|pfx|kdbx|sqlite|db|env)$/i.test(input))throw new ToolError('请选择工作目录内可投递的相对路径')
  const root=process.env.LC_EXPORT_ROOT || (codex ? join(homedir(),'LittleCase','Outbox') : process.cwd())
  if(!isAbsolute(root))throw new ToolError('请为投递目录设置绝对路径')
  const base=await realpath(root)
  const path=resolve(base,input)
  const child=relative(base,path)
  if(base===parse(base).root || !child || child.startsWith('..'+sep) || isAbsolute(child) || await realpath(path)!==path)
    throw new ToolError('文件超出可投递范围')
  const info=await lstat(path,{bigint:true})
  if(!info.isFile() || info.nlink!==1n)throw new ToolError('只支持普通文件')
  const file=await open(path,'r')
  try {
    const stat=await file.stat({bigint:true})
    if(stat.dev!==info.dev || stat.ino!==info.ino || await realpath(path)!==path) throw new ToolError('文件已发生变化')
    const operation=randomUUID()
    const saved=await client.save('files',operation,file.createReadStream(),{
      'Content-Type':'application/octet-stream','Content-Length':String(stat.size),
      'X-File-Name':encodeURIComponent(basename(path)),'X-Operation':operation
    })
    return saved.file
  } finally {await file.close()}
}

// Collect independent uploads. Missing files stay explicit and never receive a download URL.
async function collect(client,paths) {
  if(!Array.isArray(paths)||paths.length>50)throw new ToolError('请检查附件清单')
  const files=[]
  for (const path of paths){
    if(typeof path!=='string')throw new ToolError('请检查附件路径')
    try {
      const file=await sendFile(client,path)
      files.push({id:file.id,name:file.name})
    } catch {
      files.push({name:basename(path).slice(0,240)||'未上传的附件'})
    }
  }
  return files
}

// Validate the visible call envelope before reading files or generating a server write.
export async function invoke(name,args,meta) {
  const spec=tools.find(t=>t.name===name)?.inputSchema
  if(!spec || !args || typeof args!=='object' || Array.isArray(args) ||
    Object.keys(args).some(k=>!Object.hasOwn(spec.properties,k)) ||
    !spec.required.every(k=>Object.hasOwn(args,k)))throw new ToolError('工具名称或字段无效')
  if(name==='request_input' && !['form','question'].includes(args.type))throw new ToolError('交互类型无效')
  if(name==='send_text' && args.progress!==undefined && typeof args.progress!=='boolean')throw new ToolError('进度标识无效')
  let host
  try {host=connection()} catch {throw new ToolError('请在设备上完成 LittleCase 配对或检查系统凭据存储')}
  const client=channel(host,meta)
  if(['get_response','cancel_request','request_input'].includes(name) && !client.scoped)
    throw new ToolError('缺少可信的任务上下文，当前客户端只支持单向投递')
  if(name==='get_response'||name==='cancel_request'){
    if(typeof args.requestId!=='string'||!uuid.test(args.requestId))throw new ToolError('请提供请求标识')
    const path='requests/'+args.requestId+'/'
    const result=await client.call(path+(name==='get_response'?'response':'cancel'),{})
    if(result.status==='submitted') {
      try {
        await client.call(path+'received',{})
        result.status='received'
      } catch {result.acknowledged=false}
    }
    return result
  }
  const {progress,paths,path,...data}=args
  const map={send_file:'file',send_text:progress?'progress':'message',send_notification:'notification',send_chart:'chart',send_report:'report'}
  data.type=map[name]??data.type
  const op=randomUUID()
  let file
  if(name==='send_file') {
    file=await sendFile(client,path)
    data.title=file.name
    data.attachments=[{id:file.id}]
  }
  if(name==='send_report')data.attachments=await collect(client,paths??[])
  const saved=await client.save('items',op,{...data,op})
  return {id:saved.id,requestId:name==='request_input'?saved.id:undefined,file,attachments:saved.attachments}
}

// Return only curated errors, never arbitrary remote responses or local paths.
export function problem(error) {
  return error instanceof ToolError?error.message:'未完成操作，请检查文件、设备连接或证书'
}
