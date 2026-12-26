const { contextBridge,ipcRenderer }=require('electron')

// Subscribe without passing the privileged IPC event to page callbacks.
function observe(channel,handler){
  const listener=(_,value)=>handler(value)
  ipcRenderer.on(channel,listener)
  return ()=>ipcRenderer.removeListener(channel,listener)
}

// Expose finite operations only. The page cannot select system paths or execute arbitrary IPC.
contextBridge.exposeInMainWorld('littlecase',{
  ...process.platform==='win32'?{
    rates:()=>ipcRenderer.invoke('rates'),
    release:op=>ipcRenderer.invoke('release',op),
    onRelease:handler=>observe('release-state',handler),
    panel:name=>ipcRenderer.invoke('panel',name),
    copyImage:bytes=>ipcRenderer.invoke('copy-image',bytes),
    onPanelShow:callback=>observe('panel-show',callback),
    onPanelEdge:callback=>observe('panel-edge',callback),
    onConsole:callback=>observe('panel-management',callback)
  }:{},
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
