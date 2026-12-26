import { app,BrowserWindow,clipboard,ClipboardItem,dialog,ipcMain,Notification,protocol,session,shell } from 'electron'
import { createPanel } from './panel.mjs'
import { fileURLToPath } from 'node:url'
import { createWriteStream,existsSync,readFileSync,writeFileSync } from 'node:fs'
import { unlink,rename } from 'node:fs/promises'
import { join,basename } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { randomUUID,createHash } from 'node:crypto'
import { root,uuid,route,trustSystem,instance,downloadFile,deviceId,fetchOwner } from './transport.mjs'
import { WindowsUpdates,installArchive,switchShortcuts } from './updates.mjs'
import { meter } from './transfer-stream.mjs'
import { setupWindow,showManagement } from './management.mjs'

protocol.registerSchemesAsPrivileged([{scheme:'littlecase',privileges:{
  standard:true,secure:true,supportFetchAPI:true,stream:true
}}])
app.setName('LittleCase')
app.setAppUserModelId('org.littlecase.desktop')
const windows=process.platform==='win32'
let win,panel
let setup
let settings
let reminders=false
const notices=new Map()

// Restrict all IPC to this application's isolated top-level frame.
function action(name,handler) {
  ipcMain.handle(name,(event,...args)=>{
    if(event.sender!==win?.webContents || event.senderFrame!==win.webContents.mainFrame || event.senderFrame.url!==root)
      throw new Error('无效来源')
    return handler(...args)
  })
}

// Save only to an OS-selected destination. Replace the selected path after a complete stream.
async function save(id,name) {
  if(!uuid.test(id) || typeof name!=='string' || name!==basename(name) || /[\\/:*?"<>|\0]/.test(name) || name.length>255)return 'invalid'
  let folder=''
  try{folder=app.getPath('downloads')}catch{/* Let the OS choose its default directory. */}
  panel?.command('picking')
  let choice
  try{choice=await dialog.showSaveDialog(win,{defaultPath:join(folder,name)})}
  finally{panel?.command('picked')}
  if(choice.canceled || !choice.filePath)return 'cancelled'
  const temp=choice.filePath+'.'+randomUUID()+'.part'
  let created=false
  try {
    const response=await downloadFile(id,'/api/files/'+id+'/content')
    if(!response.ok || !response.body)return 'unavailable'
    const out=createWriteStream(temp,{flags:'wx',mode:0o600})
    out.once('open',()=>{created=true})
    await pipeline(response.body,out)
    if(out.bytesWritten!==Number(response.headers.get('content-length')))throw new Error()
    await rename(temp,choice.filePath)
    return 'saved'
  } catch {
    if(created)await unlink(temp).catch(()=>{})
    return 'failed'
  }
}

// Accept a still PNG only, never an arbitrary OS format or untrusted source URL.
async function copyImage(data){
  if(!windows||!(data instanceof Uint8Array)||data.length<33||data.length>256*1024*1024)return false
  const bytes=Buffer.from(data.buffer,data.byteOffset,data.byteLength)
  if(bytes.toString('hex',0,16)!=='89504e470d0a1a0a0000000d49484452')return false
  const pixels=bytes.readUInt32BE(16)*bytes.readUInt32BE(20)
  if(!pixels||pixels>64*1024*1024)return false
  const image=new Blob([bytes],{type:'image/png'})
  await clipboard.write([new ClipboardItem({'image/png':image})])
  return true
}

// Reopen a hidden tray panel as well as an ordinary desktop window.
function reveal(){
  if(panel)return panel.show()
  if(win?.isMinimized())win.restore()
  win?.show()
  win?.focus()
}

// The OS sees only a generic label. Reopening always asks the server for the current item.
function notify(id) {
  if(!reminders || typeof id!=='string' || !uuid.test(id) || notices.has(id) || !Notification.isSupported())return
  const toast=new Notification({title:'LittleCase',body:'收件箱有新内容'})
  notices.set(id,toast)
  toast.on('click',()=>{
    if(win?.isDestroyed() || !win)return
    reveal()
    win.webContents.send('open-item',id)
  })
  for(const event of ['close','failed'])toast.once(event,()=>notices.delete(id))
  toast.show()
}

// The updater acts only on the same paired owner, using the current user's versioned install root.
function setupUpdates(){
  const base=join(process.env.LOCALAPPDATA,'Programs','LittleCase')
  const busy=()=>setup?.busy||meter.snapshot().jobs.length>0
  const updates=new WindowsUpdates({
    root:join(app.getPath('userData'),'windows-updates'),current:app.getVersion(),request:fetchOwner,busy,
    identity:()=>instance()&&createHash('sha256').update(JSON.stringify([instance(),deviceId()])).digest('hex'),
    notify:state=>{if(win&&!win.isDestroyed())win.webContents.send('release-state',state)},
    async install(file,offer,valid){
      const exe=await installArchive(file,offer,base)
      if(!valid())throw new Error()
      switchShortcuts(app,shell,exe,base)
      if(busy())throw new Error()
      updates.discard()
      app.relaunch({execPath:exe,args:[]})
      app.quit()
    }
  })
  action('release',op=>updates.command(op))
  app.on('will-quit',()=>updates.reset())
}

// Keep system integration local, deny permission escalation and block all remote page loads.
function createWindow() {
  win=new BrowserWindow({
    width:1100,height:820,minWidth:320,minHeight:440,show:false,autoHideMenuBar:true,frame:!windows,
    webPreferences:{
      preload:fileURLToPath(new URL('./preload.cjs',import.meta.url)),
      nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false
    }
  })
  win.removeMenu()
  setup=setupWindow(win)
  if(windows)panel=createPanel(win)
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  // A paired launch waits briefly for the renderer to choose its size. Never reopen on background refresh.
  const current=win
  let shown=false,timeout
  function firstShow(){
    if(shown||current.isDestroyed())return
    shown=true
    clearTimeout(timeout)
    current.show()
  }
  current.once('panel-ready',firstShow)
  current.once('ready-to-show',()=>{
    if(!windows||!instance())firstShow()
    else if(!shown)timeout=setTimeout(firstShow,2000)
  })
  win.on('closed',()=>{win=null;panel=null})
  win.loadURL(root).then(()=>{
    if(process.argv.includes('--manage')&&setup.available())void showManagement()
  })
}

if(!app.requestSingleInstanceLock())app.quit()
else app.whenReady().then(()=>{
  app.on('second-instance',(_event,args)=>{
    reveal()
    if(win&&args.includes('--manage'))void showManagement()
  })
  trustSystem(windows?join(app.getPath('userData'),'inbox-cache-v1'):undefined)
  settings=join(app.getPath('userData'),'notify.txt')
  reminders=existsSync(settings) && readFileSync(settings,'utf8')==='on'
  protocol.handle('littlecase',route)
  session.defaultSession.setPermissionRequestHandler((_web,_permission,callback)=>callback(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
  action('instance',instance)
  action('setup',input=>setup.task(input))
  action('management',()=>showManagement())
  action('save',save)
  if(windows){
    setupUpdates()
    action('rates',()=>meter.snapshot())
    action('panel',name=>{
      const result=panel.command(name)
      if(name==='room'||name==='setup')win.emit('panel-ready')
      return result
    })
    action('copy-image',copyImage)
  }
  action('copy',text=>{
    if(typeof text!=='string'||text.length>100000)throw new Error('不支持复制')
    return clipboard.writeText(text)
  })
  action('reminders',enabled=>{
    if(typeof enabled==='boolean') {
      writeFileSync(settings,enabled?'on':'off',{mode:0o600})
      reminders=enabled
    }
    return reminders
  })
  action('notify',notify)
  createWindow()
  app.on('activate',()=>{if(!win)createWindow()})
})
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()})
