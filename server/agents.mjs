import { atomic,changed } from './data.mjs'
import { valid } from './devices.mjs'
import { requireThat,shape,content,key,label,readJson,digest,Fault } from './input.mjs'
import { fileInfo,prior,publish } from './inbox.mjs'
import { upload,uploadReceipt } from './files.mjs'

const modes=['message','progress','report','notification','chart','question','form','file']

// Bound the shape and cost of every display structure received from an agent.
function list(value,limit,minimum=0) {
  requireThat(Array.isArray(value) && value.length>=minimum && value.length<=limit)
  return value
}

// Use one validated dataset for the graph and table. Missing observations stay null.
function chartData(value) {
  const c=shape(value,['title','labels','series','range','unit','style'])
  const labels=list(c.labels,366,1).map(v=>label(v,48))
  const series=list(c.series,8,1).map(item=>{
    const {name,values}=shape(item,['name','values'])
    list(values,labels.length,labels.length)
    requireThat(values.every(n=>n===null || (Number.isFinite(n) && Math.abs(n)<=Number.MAX_SAFE_INTEGER)))
    return {name:label(name,48),values}
  })
  requireThat(['line','bar','table'].includes(c.style??'line'))
  return {title:label(c.title),unit:label(c.unit,30),range:label(c.range),style:c.style??'line',labels,series}
}

// Validate both initial field values and later submitted answers on the server.
function fieldValue(field,value,final=false) {
  if (value===undefined && (!final || !field.required)) return
  if (field.type==='text') {
    requireThat(!final || !field.required || content(value,10000).trim(),'请填写必填项')
    return content(value,10000)
  }
  const answers=field.type==='multi'?list(value,field.options.length):[value]
  requireThat(!final || !field.required || answers.length>0,'请选择必填项')
  requireThat(answers.every(v=>field.options.includes(v)) && new Set(answers).size===answers.length,'选项无效')
  return value
}

// Permit only known controls. Never execute markup or scripts provided by the client.
function controls(value) {
  const ids=new Set()
  return list(value,32,1).map(raw=>{
    const field=shape(raw,['id','label','type','options','initial','required'])
    const id=label(field.id,48)
    requireThat(/^[a-zA-Z][\w-]*$/.test(id) && !Object.hasOwn(Object.prototype,id) && !ids.has(id))
    ids.add(id)
    const type=field.type
    requireThat(['text','single','multi'].includes(type))
    const required=field.required??false
    requireThat(typeof required==='boolean')
    const options=type==='text'?undefined:list(field.options,64,1).map(v=>label(v,200))
    if(options) requireThat(new Set(options).size===options.length)
    const control={id,type,label:label(field.label,160),options,required}
    return {...control,initial:fieldValue(control,field.initial)}
  })
}

// Verify every reference against the same authenticated device and caller context.
function attachments(db,actor,raw) {
  return list(raw,50).map(a=>{
    const {id,name}=shape(a,['id','name'])
    if(!id)return {name:label(name,255),state:'missing'}
    const file=db.prepare('SELECT name FROM objects WHERE id=? AND device=? AND context=?').get(key(id),actor.id,actor.context)
    requireThat(file,'附件不存在或不属于本次调用',403)
    return {id,name:file.name}
  })
}

// Never disclose another task's chart, even if the caller supplies a valid item id.
function linkedChart(db,actor,id) {
  const row=db.prepare("SELECT payload FROM items WHERE id=? AND type='chart' AND device=? AND context=?")
    .get(key(id),actor.id,actor.context)
  requireThat(row,'图表不可用',403)
  return JSON.parse(row.payload).chart
}

// Deliver messages independently of interactive requests, preserving each actual attachment state.
function post(db,actor,body) {
  const {type,title,task,project,text,chart,chartId,fields,op,attachments:files,verified,unverified}=shape(body,
    ['op','type','title','task','project','text','chart','chartId','fields','attachments','verified','unverified'])
  requireThat(modes.includes(type) && !(chart && chartId))
  const interactive=type==='form'||type==='question'
  requireThat(interactive===(fields!==undefined))
  requireThat(actor.trusted || !interactive,'该客户端无法验证原会话，仅支持单向投递',403)
  requireThat(type==='report'||(verified===undefined && unverified===undefined))
  const source=label(actor.source,60)
  const data={
    text:content(text??''),task:task?label(task,200):undefined,project:project?label(project,200):undefined,
    fields:interactive?controls(fields):undefined,
    chart:chart?chartData(chart):chartId?linkedChart(db,actor,chartId):undefined,
    attachments:attachments(db,actor,files??[]),
    verified:verified?list(verified,100).map(s=>label(s,1000)):undefined,
    unverified:unverified?list(unverified,100).map(s=>label(s,1000)):undefined
  }
  requireThat(type!=='chart' || data.chart)
  if(type==='file') {
    requireThat(data.attachments.length===1 && data.attachments[0].id)
    data.file=data.attachments[0].id
    data.attachments=[]
  }
  requireThat(data.text.trim() || data.file || data.fields || data.chart || type==='report','请填写消息正文')
  return atomic(db,()=>{
    const saved=prior(db,actor,op)
    if(saved)return saved
    const terms=[...data.attachments.map(f=>f.name),...(data.verified??[]),...(data.unverified??[]),
      ...(data.fields??[]).flatMap(f=>[f.label,...(f.options??[])]),data.chart?.title,...(data.chart?.series??[]).map(s=>s.name)]
    const row=publish(db,actor,op,{category:'agents',source,type,title:label(title,240),payload:data,terms})
    if(interactive) db.prepare('INSERT INTO interactions(item) VALUES (?)').run(row.id)
    return {...row,attachments:data.attachments.map(f=>f.id?fileInfo(db,f.id):f)}
  })
}

// First valid submission wins. A retry of the same operation gets the original receipt.
export function owner({db},actor,verb,body) {
  const match=/^POST \/requests\/([^/]+)\/responses$/.exec(verb)
  requireThat(match,'接口不存在',404)
  const id=key(match[1])
  const {op,values}=shape(body,['op','values'])
  key(op)
  return atomic(db,()=>{
    const row=db.prepare('SELECT r.*,i.payload FROM interactions r JOIN items i ON i.id=r.item WHERE r.item=?').get(id)
    requireThat(row,'请求不存在',404)
    requireThat(!row.cancelled,'请求已撤销',409)
    if (row.submitted) {
      requireThat(row.responder===actor.id && row.operation===op,'已在其他位置提交',409)
      return {submitted:row.submitted}
    }
    const fields=JSON.parse(row.payload).fields
    shape(values,fields.map(f=>f.id))
    const data=Object.fromEntries(fields.map(f=>[f.id,fieldValue(f,values[f.id],true)]))
    requireThat(Object.values(data).some(v=>Array.isArray(v)?v.length:v?.trim()),'请先填写内容')
    const now=Date.now()
    db.prepare('UPDATE interactions SET result=?,submitted=?,operation=?,responder=? WHERE item=?')
      .run(JSON.stringify(data),now,op,actor.id,id)
    changed(db,'response',id)
    return {submitted:now}
  })
}

// The receipt means the caller adapter acknowledged the answer, never that its task resumed.
function response(db,actor,id,action) {
  requireThat(actor.trusted,'无法验证调用上下文',403)
  return atomic(db,()=>{
    const row=db.prepare('SELECT r.* FROM interactions r JOIN items i ON i.id=r.item WHERE i.id=? AND i.device=? AND i.context=?')
      .get(key(id),actor.id,actor.context)
    requireThat(row,'请求不存在或不属于此任务',403)
    if(row.cancelled)return {status:'cancelled'}
    if(action==='cancel') {
      requireThat(!row.submitted,'已提交的请求无法撤销',409)
      db.prepare('UPDATE interactions SET cancelled=? WHERE item=?').run(Date.now(),id)
      changed(db,'cancel',id)
      return {status:'cancelled'}
    }
    if (!row.submitted)return {status:'open'}
    if (action==='received' && !row.received) {
      db.prepare('UPDATE interactions SET received=? WHERE item=?').run(Date.now(),id)
      changed(db,'receipt',id)
    }
    if (action==='received'||row.received)return {status:'received'}
    return {status:'submitted',values:JSON.parse(row.result)}
  })
}

// No owner-only route is reachable through this capability. Caller binding lives outside tool arguments.
export async function tool(store,actor,req,verb) {
  const {db}=store
  const binding=req.headers['x-lc-context']
  requireThat(typeof binding==='string' && /^[\w-]{43}$/.test(binding),'调用上下文缺失',403)
  actor.context=digest(binding)
  actor.trusted=req.headers['x-lc-scope']==='bound'
  actor.source=req.headers['x-lc-source'] ?? 'MCP'
  if (verb==='POST /tool/files') return upload(store,actor,req)
  if (verb==='POST /tool/items') {
    const body=await readJson(req)
    requireThat(valid(db,actor),'设备连接已失效',401)
    return post(db,actor,body)
  }
  const previous=/^GET \/tool\/operations\/([^/]+)$/.exec(verb)
  if(previous)return {saved:uploadReceipt(db,actor,previous[1])??prior(db,actor,previous[1])??null}
  const match=/^POST \/tool\/requests\/([^/]+)\/(response|received|cancel)$/.exec(verb)
  if(match)return response(db,actor,match[1],match[2])
  throw new Fault(403,'工具无法访问此内容')
}
