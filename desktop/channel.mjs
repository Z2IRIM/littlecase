import {readFileSync} from 'node:fs'
import {ensure,failure,launch,SetupFailure} from './ssh.mjs'

const files=['admin','agents','data','devices','events','files','http','inbox','input','main','maintenance','push','updates']
  .map(name=>'server/'+name+'.mjs').concat('control/entry.py','control/host.py','control/worker.mjs','control/vault.mjs','LICENSE')
const read=path=>readFileSync(new URL('../'+path,import.meta.url))
const manifest=JSON.parse(read('package.json'))
export const version=manifest.serviceVersion||manifest.version

// Ship only this installed bundle. Form values are JSON data, never shell or Python source.
export function provision(profile,request,progress){
  const body={...request}
  if(body.op!=='probe')body.files=Object.fromEntries(files.map(path=>[path,read(path).toString('base64')]))
  const encoded=Buffer.from(JSON.stringify(body)).toString('base64')
  const program=read('control/provision.py').toString()+'\nmain("'+encoded+'")\n'
  return new Promise((resolve,reject)=>{
    const child=launch(profile,'probe')
    let output='',stderr='',answer,done=false
    const timeout=setTimeout(()=>finish('timeout'),request.op==='probe'?60000:1500000)
    // Never repeat a write whose result may have been lost.
    function finish(reason){
      if(done)return
      done=true
      clearTimeout(timeout)
      if(reason){child.kill();reject(new SetupFailure(reason))}
      else resolve(answer)
    }
    child.stderr.on('data',chunk=>{if(stderr.length<8192)stderr+=chunk})
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      output+=chunk
      if(output.length>65536)return finish('invalid')
      const lines=output.split('\n')
      output=lines.pop()
      for(const line of lines){
        try {
          const result=JSON.parse(line)
          if(result.step)progress?.(result.step)
          else answer=result
        }catch{return finish('invalid')}
      }
    })
    child.stdin.on('error',()=>{})
    child.on('error',()=>finish('ssh')).on('close',code=>{
      if(code!==0||!answer)return finish(failure(stderr))
      finish(answer.ok?null:answer.reason||'incomplete')
    })
    child.stdin.end(program)
  })
}

// Serialize commands and authenticate the instance on each newly opened SSH session.
export class ConsoleChannel {
  #child
  #pending
  #queue=Promise.resolve()
  constructor(profile){this.profile=profile}
  close(){
    const previous=this.#child
    this.#child=null
    previous?.kill()
    this.#pending?.reject(new SetupFailure('ssh'))
    this.#pending=null
  }
  // Bind each response to one pending request, dropping malformed or unsolicited output.
  #open(){
    const child=launch(this.profile,'manage')
    this.#child=child
    let buffer='',stderr=''
    const end=()=>{
      if(child!==this.#child)return
      this.#pending?.reject(new SetupFailure(failure(stderr)))
      this.#pending=null;this.close()
    }
    child.on('error',end).on('close',end)
    child.stdin.on('error',end)
    child.stderr.on('data',chunk=>{if(stderr.length<8192)stderr+=chunk})
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      if(this.#child!==child)return
      buffer+=chunk
      if(!this.#pending||buffer.length>8388608)return end()
      if(!buffer.endsWith('\n'))return
      try{
        const result=JSON.parse(buffer)
        this.#pending.resolve(result)
        buffer='';this.#pending=null
      }catch{end()}
    })
  }
  // Bound hung operations without silently reconnecting and replaying them.
  #send(request){
    const line=JSON.stringify(request)
    ensure(Buffer.byteLength(line)<8191)
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>this.close(),['backup','stage','activate','verify'].includes(request.op)?1800000:120000)
      this.#pending={resolve:r=>{clearTimeout(timeout);resolve(r)},reject:e=>{clearTimeout(timeout);reject(e)}}
      this.#child.stdin.write(line+'\n')
    })
  }
  // Never send a mutation after a profile has been redirected to a different instance.
  call(request){
    const result=this.#queue.then(async()=>{
      if(!this.#child){
        this.#open()
        const intro=await this.#send({op:'status'})
        if(!intro?.ok||intro.origin!==this.profile.origin){this.close();throw new SetupFailure('different')}
        if(request.op==='status'&&!request.filter&&!request.result&&!request.page)return intro
      }
      const reply=await this.#send(request)
      if(request.op==='status'&&reply.ok&&reply.origin!==this.profile.origin){
        this.close();throw new SetupFailure('different')
      }
      return reply
    })
    this.#queue=result.catch(()=>{})
    return result
  }
}
