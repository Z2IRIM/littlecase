import { randomUUID } from 'node:crypto'

// Measure file payloads at the upstream HTTP stream, not the renderer-to-main IPC boundary.
export class TransferMeter {
  #active=new Map()
  #history=[]
  #delta={up:0,down:0}
  #then=performance.now()
  #timer
  onChange

  // Start the clock on demand. Keep the trailing thirty seconds after the last transfer.
  start(direction,name,total,fileId,operation) {
    const id=randomUUID()
    const transfer={id,direction,name,total,fileId,operation,bytes:0,last:0,speed:0}
    this.#active.set(id,transfer)
    if(!this.#timer){
      this.#then=performance.now()
      this.#timer=setInterval(()=>this.#tick(),1000)
      this.#timer.unref()
    }
    this.onChange?.()
    return {
      add:count=>{
        if(!this.#active.has(id))return
        const first=transfer.bytes===0
        transfer.bytes+=count
        this.#delta[direction]+=count
        if(first)this.onChange?.()
      },
      finish:()=>{if(this.#active.delete(id))this.onChange?.()}
    }
  }

  // Use elapsed monotonic time even if a busy main process delays the timer.
  #tick(){
    const now=performance.now()
    const seconds=(now-this.#then)/1000
    this.#then=now
    this.#history.push({up:this.#delta.up/seconds,down:this.#delta.down/seconds,time:now})
    this.#history=this.#history.filter(point=>now-point.time<=30000).slice(-31)
    this.#delta={up:0,down:0}
    for(const job of this.#active.values()){
      job.speed=(job.bytes-job.last)/seconds
      job.last=job.bytes
    }
    if(!this.#active.size&&!this.#history.some(point=>point.up||point.down))this.clear()
    else this.onChange?.()
  }

  // Include the first partial second for short jobs without extrapolating a burst or
  // counting it a second time in the graph. Prefer a full interval when available.
  snapshot(){
    const now=performance.now()
    const last=this.#history.at(-1)
    const seconds=Math.max(1,(now-this.#then)/1000)
    const recent=last&&now-last.time<2000?last:undefined
    const live={up:recent?.up||this.#delta.up/seconds,down:recent?.down||this.#delta.down/seconds}
    return {live,
      history:this.#history.map(({up,down,time})=>({up,down,age:(now-time)/1000})),
      jobs:Array.from(this.#active.values(),({last,...job})=>job)}
  }

  // Late callbacks are inert after revocation or a change of owner.
  clear(){
    clearInterval(this.#timer)
    this.#timer=undefined
    this.#active.clear()
    this.#history=[]
    this.#delta={up:0,down:0}
    this.onChange?.()
  }
}
