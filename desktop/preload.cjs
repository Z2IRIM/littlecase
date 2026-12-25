const { contextBridge,ipcRenderer }=require('electron')

// Expose finite operations only. The page cannot select system paths or execute arbitrary IPC.
contextBridge.exposeInMainWorld('littlecase',{
  instance:()=>ipcRenderer.invoke('instance'),
  setup:input=>ipcRenderer.invoke('setup',input),
  management:()=>ipcRenderer.invoke('management'),
  onManagementClose:handler=>{
    const listener=()=>handler()
    ipcRenderer.on('management-closed',listener)
    return ()=>ipcRenderer.removeListener('management-closed',listener)
  },
  onSetupProgress:handler=>{
    const listener=(_,step)=>handler(step)
    ipcRenderer.on('setup-progress',listener)
    return ()=>ipcRenderer.removeListener('setup-progress',listener)
  },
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
