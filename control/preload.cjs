const { contextBridge,ipcRenderer }=require('electron')

contextBridge.exposeInMainWorld('consoleBridge',{
  call:request=>ipcRenderer.invoke('manage',request),
  copy:code=>ipcRenderer.invoke('copy-grant',code)
})
