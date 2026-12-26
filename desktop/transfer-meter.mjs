import { randomUUID } from 'node:crypto'

// Measure file payloads at the upstream HTTP stream, not the renderer-to-main IPC boundary.
export class TransferMeter {
  #active=new Map()
  #history=[]
  #delta={up:0,down:0}
  #then=performance.now()
  #timer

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
    return {
      add:count=>{
        if(!this.#active.has(id))return
        transfer.bytes+=count
        this.#delta[direction]+=count
      },
      finish:()=>this.#active.delete(id)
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
  }

  // Send only public transfer information across the isolated bridge.
  snapshot(){
    const now=performance.now()
    return {history:this.#history.map(({up,down,time})=>({up,down,age:(now-time)/1000})),
      jobs:Array.from(this.#active.values(),({last,...job})=>job)}
  }

  // Late callbacks are inert after revocation or a change of owner.
  clear(){
    clearInterval(this.#timer)
    this.#timer=undefined
    this.#active.clear()
    this.#history=[]
    this.#delta={up:0,down:0}
  }
}
