import encodeQR from 'qr'

// Encode the same short-lived grant offline, without a URL, image request or saved file.
export function drawInvitation(canvas:HTMLCanvasElement, origin:string, code:string) {
  if (!/^https:\/\//.test(origin) || !/^[0-9a-f]{32}$/.test(code)) return
  const data=JSON.stringify({littlecase:1,origin:new URL(origin).origin,code})
  const cells=encodeQR(data,'raw',{border:4,ecc:'medium'})
  const unit=6
  canvas.width=canvas.height=cells.length*unit
  const ctx=canvas.getContext('2d')!
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle='#000'
  cells.forEach((row,y)=>row.forEach((dark,x)=>{
    if(dark) ctx.fillRect(x*unit,y*unit,unit,unit)
  }))
}
