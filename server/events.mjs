import { valid } from './devices.mjs'
import { revision } from './inbox.mjs'

// Revalidate in-flight requests and stream only invalidations, never the private body.
export function connections(db) {
  const active = new Map()
  const streams = new Map()

  // Closing a response also cleans up aborted clients.
  function watch(actor,res) {
    active.set(res,actor)
    res.once('close',()=>{
      streams.delete(res)
      active.delete(res)
    })
  }

  // Disconnect on administrative reset even while no data events are flowing.
  function sync() {
    const latest = revision(db)
    for (const [res,actor] of active) {
      if (!valid(db,actor)) {
        res.destroy()
        continue
      }
      const cursor = streams.get(res)
      if (!cursor || res.writableNeedDrain) continue
      if (cursor.seq !== latest) {
        // Advance only to the last change sent. A burst must not discard new-item alerts.
        const changes = db.prepare('SELECT seq,item,action FROM changes WHERE seq>? ORDER BY seq LIMIT 100').all(cursor.seq)
        const reset = cursor.seq > latest || changes[0]?.seq!==cursor.seq+1
        const through = reset ? latest : changes.at(-1).seq
        const data = {revision:through,changes:reset?[]:changes,reset}
        res.write('id: '+through+'\ndata: '+JSON.stringify(data)+'\n\n')
        cursor.seq = through
      } else if (Date.now()-cursor.beat>=15000) {
        res.write(': online\n\n')
        cursor.beat=Date.now()
      }
    }
  }

  // Reconnects resume from the most recently observed journal sequence.
  function subscribe(req,res,url) {
    const seq = Number(req.headers['last-event-id'] ?? url.searchParams.get('after') ?? 0)
    res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'})
    res.write('retry: 3000\n\n')
    streams.set(res,{seq:Number.isSafeInteger(seq)?seq:0,beat:Date.now()})
    sync()
  }

  return {watch,sync,subscribe}
}
