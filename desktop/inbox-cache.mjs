import { createCipheriv,createDecipheriv,createHash,hkdfSync,randomBytes,randomUUID } from 'node:crypto'
import { mkdir,readFile,readdir,rename,rm,stat,unlink,utimes,writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const maximum=12*1024**2
const budget=160*1024**2
const day=86400000

// A disposable authenticated cache. Filenames contain no addresses, user names or message content.
export class InboxCache {
  #dir
  #key
  #files=new Map()
  #revision
  #clock=0
  #active=true
  #pending=Promise.resolve()
  #sweepAt=0

  // Derive a local encryption key per pairing without writing the credential to disk.
  constructor(root,owner){
    const scope=createHash('sha256').update(JSON.stringify([owner.origin,owner.device.id])).digest('hex')
    this.#dir=join(root,scope)
    this.#key=hkdfSync('sha256',owner.token,scope,'LittleCase Windows inbox cache v1',32)
  }

  // Serialize atomic replacement, eviction and final deletion, including after a failed write.
  #enqueue(work){
    this.#pending=this.#pending.then(work).catch(()=>{})
    return this.#pending
  }

  // Never treat a failed read, authentication or parse as a valid hit.
  async #read(name){
    try{
      const path=join(this.#dir,name)
      if((await stat(path)).size>maximum+28)return
      const blob=await readFile(path)
      const box=createDecipheriv('aes-256-gcm',this.#key,blob.subarray(0,12))
      box.setAAD(Buffer.from(name))
      box.setAuthTag(blob.subarray(12,28))
      const bytes=Buffer.concat([box.update(blob.subarray(28)),box.final()])
      if(!this.#active)return
      const now=new Date()
      void utimes(path,now,now).catch(()=>{})
      return bytes
    }catch{return undefined}
  }

  // Only a complete encrypted object can become visible to a later process.
  #write(name,bytes){
    if(!this.#active||!bytes.length||bytes.length>maximum)return
    return this.#enqueue(async()=>{
      if(!this.#active)return
      await mkdir(this.#dir,{recursive:true,mode:0o700})
      const iv=randomBytes(12)
      const box=createCipheriv('aes-256-gcm',this.#key,iv)
      box.setAAD(Buffer.from(name))
      const data=Buffer.concat([box.update(bytes),box.final()])
      const tmp=join(this.#dir,randomUUID()+'.tmp')
      try{
        await writeFile(tmp,Buffer.concat([iv,box.getAuthTag(),data]),{flag:'wx',mode:0o600})
        await rename(tmp,join(this.#dir,name))
      }finally{await unlink(tmp).catch(()=>{})}
      await this.#prune()
    })
  }

  // Apply server time as a lower bound. Trim by recent use, never by the user's Downloads folder.
  async #prune(){
    const now=this.#now()
    const entries=[]
    for(const entry of await readdir(this.#dir,{withFileTypes:true})){
      if(!entry.isFile())continue
      const path=join(this.#dir,entry.name)
      const info=await stat(path).catch(()=>null)
      if(!info)continue
      const expiry=Number(entry.name.split('.')[1])
      if(entry.name.endsWith('.tmp')||expiry<=now||entry.name==='room'&&Date.now()-info.birthtimeMs>day){
        await unlink(path).catch(()=>{})
      }else entries.push({path,size:info.size,used:info.mtimeMs})
    }
    let bytes=0
    for(const [i,item] of entries.sort((a,b)=>b.used-a.used).entries()){
      bytes+=item.size
      if(i>=128||bytes>budget)await unlink(item.path).catch(()=>{})
    }
  }

  // Use this offset for expiry checks even when the PC clock is behind the server.
  #now(){return Date.now()+this.#clock}

  // A successful authenticated session is the sole source of a reusable page revision.
  session(info){
    if(!this.#active)return
    this.#revision=info.revision
    this.#clock=Math.max(0,(info.now||0)-Date.now())
    if(Date.now()>=this.#sweepAt){
      this.#sweepAt=Date.now()+60000
      void this.#enqueue(()=>this.#prune())
    }
  }

  // Accept file descriptors only from authenticated list, detail and upload results.
  observe(item){
    if(!this.#active||!item)return
    for(const file of [item.file,...(item.attachments??[])]){
      if(!file||typeof file.id!=='string'||!/^[a-f0-9-]{36}$/.test(file.id))continue
      if(file.state!=='ready'||!(file.expires>this.#now())){
        this.forget(file.id)
        continue
      }
      const prior=this.file(file.id)
      const same=prior&&prior.expires===file.expires&&prior.bytes===file.bytes&&prior.created===file.created&&prior.thumbnail===file.thumbnail
      this.#files.delete(file.id)
      this.#files.set(file.id,same?prior:file)
      if(this.#files.size>1024)this.#files.delete(this.#files.keys().next().value)
    }
  }

  // Preserve the unfiltered first page only. Search, later pages and details always go upstream.
  async storePage(page){
    for(const item of page.items)this.observe(item)
    if(page.revision!==this.#revision)return
    const files=page.items.flatMap(item=>[item.file,...(item.attachments??[])])
    const until=Math.min(this.#now()+day,...files.filter(file=>file?.state==='ready').map(file=>file.expires))
    if(until>this.#now())await this.#write('room',Buffer.from(JSON.stringify({until,page})))
  }

  // Reject expired snapshots even before the server's expiry job advances the revision.
  async page(){
    if(!Number.isSafeInteger(this.#revision))return
    const bytes=await this.#read('room')
    if(!bytes)return
    try{
      const {until,page}=JSON.parse(bytes)
      if(!this.#active||!(until>this.#now())||page.revision!==this.#revision)return
      for(const item of page.items)this.observe(item)
      return {...page,now:this.#now()}
    }catch{return undefined}
  }

  // Only UUIDs and server expiry timestamps participate in file paths.
  file(id){return this.#files.get(id)}

  // Preview bytes share the encrypted disk budget but never the key of the original.
  canSample(file){
    return this.#active&&file?.thumbnail===true&&this.file(file.id)===file&&
      Number.isSafeInteger(file.expires)&&file.expires>this.#now()
  }

  // A local sample is only reusable after the thumbnail endpoint validates it.
  async sample(file){
    if(!this.canSample(file))return
    const bytes=await this.#read(file.id+'.'+file.expires+'.thumb-v1')
    if(this.canSample(file)&&bytes?.length&&bytes.length<=128*1024)return bytes
  }

  // Persist complete WebP bytes only after the stream closes.
  async storeSample(file,bytes){
    if(this.canSample(file)&&bytes.length>0&&bytes.length<=128*1024)
      await this.#write(file.id+'.'+file.expires+'.thumb-v1',bytes)
  }

  // Do not buffer arbitrary media, byte ranges or large file transfers.
  eligible(file){
    return this.#active&&file&&this.file(file.id)===file&&Number.isSafeInteger(file.expires)&&
      file.expires>this.#now()&&file.bytes>0&&file.bytes<=maximum
  }

  // Resolve a complete verified body. The caller must check the upstream range before reuse.
  async original(file){
    if(!this.eligible(file))return
    const bytes=await this.#read(file.id+'.'+file.expires)
    if(bytes?.length===file.bytes&&this.eligible(file))return bytes
  }

  // Store only complete bytes that match the currently authenticated descriptor.
  async store(file,bytes){
    if(this.eligible(file)&&bytes.length===file.bytes)await this.#write(file.id+'.'+file.expires,bytes)
  }

  // Remove a missing or expired file and invalidate page metadata containing it.
  forget(id){
    const file=this.file(id)
    this.#files.delete(id)
    if(!file)return
    void this.#enqueue(async()=>{
      await unlink(join(this.#dir,'room')).catch(()=>{})
      if(Number.isSafeInteger(file.expires)){
        for(const suffix of ['','.thumb-v1'])await unlink(join(this.#dir,id+'.'+file.expires+suffix)).catch(()=>{})
      }
    })
  }

  // Discard late completions before removing only this pairing's private cache.
  clear(){
    this.#active=false
    this.#files.clear()
    return this.#enqueue(()=>rm(this.#dir,{recursive:true,force:true}))
  }
}
