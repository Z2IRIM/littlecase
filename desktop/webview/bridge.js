// This script runs only in the two local top-level documents created by the native host.
(() => {
  if(top!==window || location.href!==__ENTRY__)return
  const admin=__ADMIN__, port=chrome.webview, pending=new Map(), listeners=new Map()
  let seq=0
  // Send only the operations exported by the current page role.
  function invoke(op,...args){
    return new Promise((resolve,reject)=>{
      const id=++seq
      pending.set(id,{resolve,reject})
      port.postMessage({id,op,args})
    })
  }
  // Each subscription has a matching disposer so hidden views retain a single listener.
  function listen(topic,callback){
    if(!listeners.has(topic))listeners.set(topic,new Set())
    listeners.get(topic).add(callback)
    return ()=>listeners.get(topic).delete(callback)
  }
  port.addEventListener('message',({data})=>{
    if(data.topic){
      for(const fn of listeners.get(data.topic)??[])fn(data.value)
      return
    }
    const task=pending.get(data.id)
    pending.delete(data.id)
    if(data.failed)task?.reject(new Error('未能执行此操作。'))
    else task?.resolve(data.result)
  })
  if(admin){
    // Only the Windows console replaces the shared header mark.
    document.addEventListener('DOMContentLoaded',()=>{
      const original=document.querySelector('#lc-private-console .brand svg')
      if(!original)return
      const mark=new Image(31,31)
      mark.alt=''
      mark.style.borderRadius='23%'
      mark.onload=()=>original.replaceWith(mark)
      mark.src='/LittleCaseMark.svg'
    },{once:true})
    window.consoleBridge=Object.freeze({
      integrated:true,call:input=>invoke('manage',input),
      onUpdate:fn=>listen('upgrade-progress',fn),exit:()=>invoke('exit-management'),
      copy:(code,full=false)=>invoke('copy-grant',code,full)
    })
    return
  }
  // Keep only appearance settings across ephemeral loopback origins.
  const prefs=__PREFS__
  if(prefs)localStorage.setItem('windows.appearance',JSON.stringify(prefs))
  const save=Storage.prototype.setItem
  Storage.prototype.setItem=function(k,v){
    save.call(this,k,v)
    if(this===localStorage&&k==='windows.appearance')void invoke('appearance',v)
  }
  // WebView2's native clipboard writer accepts PNG blobs without transferring image bytes in JSON.
  async function copyImage(bytes){
    if(!(bytes instanceof Uint8Array)||bytes.length<33||bytes.length>256*1024*1024)return false
    const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    if(data.getUint32(0)!==0x89504e47||data.getUint32(4)!==0x0d0a1a0a||
      data.getUint32(8)!==13||data.getUint32(12)!==0x49484452)return false
    const pixels=data.getUint32(16)*data.getUint32(20)
    if(!pixels||pixels>64*1024*1024)return false
    try{
      await navigator.clipboard.write([new ClipboardItem({'image/png':new Blob([bytes],{type:'image/png'})})])
      return true
    }catch{return false}
  }
  window.littlecase=Object.freeze({
    rates:()=>invoke('rates'),release:op=>invoke('release',op),panel:name=>invoke('panel',name),
    panelHotkey:enabled=>enabled===undefined?invoke('panel-hotkey'):invoke('panel-hotkey',enabled),
    instance:()=>invoke('instance'),setup:request=>invoke('setup',request),management:()=>invoke('management'),
    save:(id,name)=>invoke('save',id,name),copy:text=>invoke('copy',text),copyImage,
    reminders:value=>invoke('reminders',value),notify:id=>invoke('notify',id),
    onRatesChanged:fn=>listen('rates-changed',fn),
    onRelease:fn=>listen('release-state',fn),onPanelShow:fn=>listen('panel-show',fn),
    onPanelEdge:fn=>listen('panel-edge',fn),onConsole:fn=>listen('panel-management',fn),
    onManagementClose:fn=>listen('management-closed',fn),onOpen:fn=>listen('open-item',fn),
    onSetupProgress:fn=>listen('setup-progress',fn)
  })
})()
