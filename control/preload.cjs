const { contextBridge,ipcRenderer }=require('electron')

contextBridge.exposeInMainWorld('consoleBridge',{
  call:request=>ipcRenderer.invoke('manage',request),
  copy:(code,full=false)=>ipcRenderer.invoke('copy-grant',code,full),
  integrated:process.argv.includes('--lc-integrated'),
  onUpdate:handler=>{ipcRenderer.on('upgrade-progress',(_,step)=>handler(step))},
  exit:()=>ipcRenderer.invoke('exit-management')
})
