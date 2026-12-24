const { contextBridge,ipcRenderer }=require('electron')

// Expose finite operations only. The page cannot select system paths or execute arbitrary IPC.
contextBridge.exposeInMainWorld('littlecase',{
  instance:()=>ipcRenderer.invoke('instance'),
  save:(id,name)=>ipcRenderer.invoke('save',id,name),
  copy:text=>ipcRenderer.invoke('copy',text),
  reminders:enabled=>ipcRenderer.invoke('reminders',enabled),
  notify:id=>ipcRenderer.invoke('notify',id),
  onOpen:callback=>{
    const handler=(_,id)=>callback(id)
    ipcRenderer.on('open-item',handler)
    return ()=>ipcRenderer.removeListener('open-item',handler)
  }
})
