import { tools } from './schema.mjs'
import { invoke,problem } from './bridge.mjs'

const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
const pending=new Set()
let ready=false

// Keep protocol traffic on stdout. User data never enters a diagnostic stream.
function send(id,result,error) {
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result,error})+'\n')
}

// Negotiate only supported capabilities; older clients use initialize, not discovery.
async function handle(line) {
  let message
  try {message=JSON.parse(line)} catch {return send(null,undefined,{code:-32700,message:'Parse error'})}
  if(message?.jsonrpc!=='2.0' || typeof message.method!=='string')return send(null,undefined,{code:-32600,message:'Invalid request'})
  const {method,id,params}=message
  if(id===undefined)return
  if(method==='initialize'){
    ready=true
    const protocolVersion=versions.includes(params?.protocolVersion)?params.protocolVersion:versions[0]
    return send(id,{protocolVersion,capabilities:{tools:{}},serverInfo:{name:'littlecase',version:'0.1.0'}})
  }
  if(method==='ping')return send(id,{})
  if(ready && method==='tools/list')return send(id,{tools})
  if(ready && method==='tools/call'){
    try {
      const result=await invoke(params.name,params.arguments,params._meta)
      return send(id,{content:[{type:'text',text:JSON.stringify(result)}]})
    } catch(error) {
      return send(id,{isError:true,content:[{type:'text',text:problem(error)}]})
    }
  }
  send(id,undefined,{code:-32601,message:'Method not found'})
}

// Bound buffered frames and concurrent work even if the host sends malformed input.
process.stdin.setEncoding('utf8')
let buffer=''
for await (const chunk of process.stdin){
  buffer+=chunk
  let end
  while((end=buffer.indexOf('\n'))!==-1){
    const line=buffer.slice(0,end).trim()
    buffer=buffer.slice(end+1)
    if(!line)continue
    if(line.length>1048576) {send(null,undefined,{code:-32600,message:'Frame too large'});continue}
    if(pending.size>=8)await Promise.race(pending)
    const running=handle(line).finally(()=>pending.delete(running))
    pending.add(running)
  }
  if(buffer.length>1048576)break
}
await Promise.allSettled(pending)
