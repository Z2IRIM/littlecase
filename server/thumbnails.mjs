import sharp from 'sharp'
import { Fault } from './input.mjs'

// Only load raster formats already identified by the server, never SVG or PDF.
sharp.block({operation:['VipsForeignLoad']})
sharp.unblock({operation:['VipsForeignLoadJpegFile','VipsForeignLoadPngFile',
  'VipsForeignLoadWebpFile','VipsForeignLoadNsgifFile']})
sharp.cache(false)
sharp.concurrency(1)

const limit=128*1024
const budget=16*1024*1024

// Read the first frame from disk, apply EXIF orientation and omit private metadata.
async function render(path){
  try{
    const source=sharp(path,{limitInputPixels:64*1024*1024,failOn:'error',sequentialRead:true})
    const {width,height}=await source.metadata()
    if(!width||!height||width*height>64*1024*1024)throw new Error()
    for(const edge of [600,320]){
      const bytes=await source.clone().autoOrient()
        .resize(edge,edge,{fit:'inside',withoutEnlargement:true})
        .webp({quality:76,effort:2}).timeout({seconds:6}).toBuffer()
      if(bytes.length<=limit)return bytes
    }
  }catch{/* Undecodable images can still be opened via the normal original endpoint. */}
  throw new Fault(415,'无法生成缩略图')
}

// One bounded queue and memory cache per private service. No derivative on disk.
export class Thumbnails {
  #saved=new Map()
  #pending=new Map()
  #waiting=[]
  #active=0
  #size=0

  // Drop derived bytes at the same sweep as the corresponding original.
  prune(now=Date.now()){
    for(const [id,value] of this.#saved){
      if(value.expires<=now)this.#evict(id)
    }
  }

  // Charge only completed output, with a separate cap for many tiny images.
  #evict(id){
    this.#size-=this.#saved.get(id).bytes.length
    this.#saved.delete(id)
  }

  // Share a running conversion, but authorize each caller independently.
  get(file,path){
    const hit=this.#saved.get(file.id)
    if(hit){
      this.#saved.delete(file.id)
      this.#saved.set(file.id,hit)
      return hit.bytes
    }
    const existing=this.#pending.get(file.id)
    if(existing)return existing
    if(this.#waiting.length>=64)throw new Fault(503,'缩略图生成繁忙')
    const job=this.#generate(file,path).finally(()=>this.#pending.delete(file.id))
    this.#pending.set(file.id,job)
    return job
  }

  // Hand a slot to the next request even on decode failure or expiry.
  async #generate(file,path){
    if(this.#active>=2)await new Promise(resolve=>this.#waiting.push(resolve))
    else this.#active++
    try{
      if(file.expires<=Date.now())throw new Fault(410,'文件已过期')
      const bytes=await render(path)
      if(file.expires<=Date.now())throw new Fault(410,'文件已过期')
      while(this.#size+bytes.length>budget||this.#saved.size>=256)this.#evict(this.#saved.keys().next().value)
      this.#saved.set(file.id,{bytes,expires:file.expires})
      this.#size+=bytes.length
      return bytes
    }finally{
      const next=this.#waiting.shift()
      if(next)next()
      else this.#active--
    }
  }
}
